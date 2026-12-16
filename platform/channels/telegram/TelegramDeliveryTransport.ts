import type {
  ChannelDeliveryTransport,
  ChannelDeliveryTransportResult,
  ChannelImageTransport
} from '../ChannelDeliveryContracts'
import { TelegramApiClient } from './TelegramApiClient'
import { splitTelegramText } from './TelegramContracts'

/** Runtime-owned clients avoid exposing a token/reference to the delivery ledger or its DTOs. */
export class TelegramDeliveryTransport implements ChannelDeliveryTransport, ChannelImageTransport {
  private readonly clients = new Map<string, TelegramApiClient>()
  private readonly lifetimeByChannel = new Map<string, { isCurrent: () => boolean; signal: AbortSignal }>()

  setClient(channelId: string, client: TelegramApiClient, lifetime: { isCurrent: () => boolean; signal: AbortSignal }): void {
    this.clients.set(channelId, client)
    this.lifetimeByChannel.set(channelId, lifetime)
  }
  removeClient(channelId: string): void {
    this.clients.delete(channelId)
    this.lifetimeByChannel.delete(channelId)
  }

  async send(input: { channelId: string; providerConversationKey: string; text: string; idempotencyKey: string }): Promise<ChannelDeliveryTransportResult> {
    const client = this.clients.get(input.channelId)
    const lifetime = this.lifetimeByChannel.get(input.channelId)
    if (!client || !lifetime || lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
    // 会话键是 `telegram:chat:<id>`（入站写进去的就是这个），而 Telegram 的 `chat_id` 只认那串数字。
    // 以前整串直接当 chat_id 发出去 → 400 `chat not found` → 被记成「凭据被拒」，用户看到「发送失败」。
    const chatId = telegramChatId(input.providerConversationKey)
    if (!chatId) return { kind: 'failed', code: 'delivery-target-invalid' }
    let lastMessageId: number | null = null
    for (const segment of splitTelegramText(input.text)) {
      // A fence between delivery admission and a later segment must not leak a stale send.
      if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
      // 正文按纯文本发（用户 2026-12-06：手机端不渲染 markdown，不要在投递层改写给模型留自由空间）：
      // 按 MarkdownV2 发的话，正文里 `(` `.` `!` 这类保留字符会被上游拒一次再 plain 重发，每条发两次。
      // 注意：markdown **不在这里转**——是否用纯文本由给模型的 prompt 要求（ExternalContentGuard 的频道包装）。
      // 下面「parse entities → 整条 plain 重发」的兜底保留：别的平台/边界仍可能走到它。
      let response = await client.sendMessage(chatId, segment, true, lifetime.signal)
      if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
      if (!response.ok && response.parseRejected) {
        if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
        response = await client.sendMessage(chatId, segment, true, lifetime.signal)
        if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
      }
      if (!response.ok) return mapFailure(response.code, response.providerDetail)
      if (typeof response.value.messageId === 'number') lastMessageId = response.value.messageId
    }
    // 上游 id 是证据，也是「这条到底进没进会话」的唯一凭据：一个都没拿到 → 未确认，不是已送达。
    if (lastMessageId === null) return { kind: 'unknown-after-send' }
    return {
      kind: 'delivered',
      detail: JSON.stringify({ telegramMessageId: lastMessageId }),
      providerMessageId: String(lastMessageId)
    }
  }

  supportsIdempotency(): boolean { return false }

  /** 这一条通道现在能不能发图：与文本同一份运行时所有权（客户端在、代际没被围栏）。 */
  supportsImage(channelId: string): boolean {
    const client = this.clients.get(channelId)
    const lifetime = this.lifetimeByChannel.get(channelId)
    return Boolean(client && lifetime && !lifetime.signal.aborted && lifetime.isCurrent())
  }

  /**
   * 发图 + caption（`sendPhoto`）。caption 的 Markdown 回落与文本同一套：
   * 上游回 `parse entities` 就整条以纯文本重发一次，**仍是同一条消息**（不拆两条）。
   */
  async sendImage(input: {
    channelId: string
    providerConversationKey: string
    image: { mime: string; bytes: Uint8Array }
    caption: string
    idempotencyKey: string
  }): Promise<ChannelDeliveryTransportResult> {
    const client = this.clients.get(input.channelId)
    const lifetime = this.lifetimeByChannel.get(input.channelId)
    if (!client || !lifetime || lifetime.signal.aborted || !lifetime.isCurrent()) {
      return { kind: 'failed', code: 'delivery-host-unavailable' }
    }
    const chatId = telegramChatId(input.providerConversationKey)
    if (!chatId) return { kind: 'failed', code: 'delivery-target-invalid' }

    let response = await client.sendPhoto({
      chatId, bytes: input.image.bytes, mime: input.image.mime, caption: input.caption, plain: false, signal: lifetime.signal
    })
    if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
    if (!response.ok && response.parseRejected) {
      response = await client.sendPhoto({
        chatId, bytes: input.image.bytes, mime: input.image.mime, caption: input.caption, plain: true, signal: lifetime.signal
      })
      if (lifetime.signal.aborted || !lifetime.isCurrent()) return { kind: 'failed', code: 'delivery-host-unavailable' }
    }
    if (!response.ok) return mapFailure(response.code, response.providerDetail, response.retryAfterMs)
    // 受理但没回 message id：我们指不出这条进了哪个会话，只能是「发出去了、未确认」。
    // 写成 delivered 就是「回执说收到、手上什么都没有」（2026-12-04）那一类错。
    if (response.value.messageId === null) return { kind: 'unknown-after-send' }
    return {
      kind: 'delivered',
      detail: JSON.stringify({ telegramMessageId: response.value.messageId }),
      providerMessageId: String(response.value.messageId)
    }
  }

  async typing(input: { channelId: string; providerConversationKey: string }): Promise<void> {
    const lifetime = this.lifetimeByChannel.get(input.channelId)
    if (!lifetime || lifetime.signal.aborted || !lifetime.isCurrent()) return
    await this.clients.get(input.channelId)?.typing(input.providerConversationKey, lifetime.signal)
  }
}

/**
 * 从入站写入的会话键里取出 Telegram 的 chat id。
 *
 * 入站统一把会话键写成 `<platform>:chat:<id>`（跨平台一致），发送侧必须按平台自己解析——
 * 直接把整串当 `chat_id`，Telegram 会回 400 `chat not found`，看起来像“凭据被拒”。
 */
export function telegramChatId(providerConversationKey: string): string | null {
  const match = /^telegram:chat:(.+)$/.exec(providerConversationKey.trim())
  const candidate = (match ? match[1] : providerConversationKey).trim()
  // 私聊/群/频道都是数字 id（可能有负号）；@name 形式不接受——那是另一套解析，别在这里猜。
  return /^-?\d+$/.test(candidate) ? candidate : null
}

function mapFailure(code: string, detail?: string, retryAfterMs?: number): ChannelDeliveryTransportResult {
  if (code === 'telegram-rate-limited') {
    // 上游的 `parameters.retry_after` 一直有解析，以前在这里被丢掉——调用点也就无法「等一次再发」。
    return {
      kind: 'failed',
      code: 'delivery-rate-limited',
      ...(detail ? { detail } : {}),
      ...(retryAfterMs === undefined ? {} : { retryAfterMs })
    }
  }
  if (code === 'telegram-provider-rejected') return { kind: 'failed', code: 'delivery-provider-rejected', ...(detail ? { detail } : {}) }
  if (code === 'telegram-network-unavailable' || code === 'telegram-proxy-unavailable') {
    return { kind: 'unknown-after-send', ...(detail ? { detail } : {}) }
  }
  return { kind: 'unknown-after-send' }
}
