import type { ChannelVerifiedInboundAttachment } from '../ChannelInboundContracts'

export type TelegramApiFailure =
  | 'telegram-rate-limited'
  | 'telegram-conflict'
  | 'telegram-provider-rejected'
  | 'telegram-network-unavailable'
  /** 代理这一跳没连上（代理没开、端口不对、隧道被拒）：与「代理通了但目标不可达」分开。 */
  | 'telegram-proxy-unavailable'

export type TelegramApiResult<T> =
  | { ok: true; value: T }
  | {
    ok: false
    code: TelegramApiFailure
    retryAfterMs?: number
    parseRejected?: boolean
    /** 脱敏后的 Chromium 错误名（`ERR_...`）。只带名字，不带 URL、不带 token。 */
    transportError?: string
    /** Telegram 自己的说明（已脱敏截断），例如 `Bad Request: chat not found`。 */
    providerDetail?: string
  }

export type TelegramUpdate = {
  update_id: number
  message?: TelegramMessage
  channel_post?: TelegramMessage
}

export type TelegramMessage = {
  message_id: number
  /** 这条消息是在回复哪一条（Telegram 原生字段）：我们靠它把提问接到发起那条推送的角色上。 */
  reply_to_message?: {
    message_id?: number
    text?: string
    caption?: string
    /** 被引用那条是谁发的：用来判「他是在回我那条」——bot 自己发的也算对我说话。 */
    from?: { id?: number | string; username?: string; is_bot?: boolean }
  }
  chat: { id: number | string; type: 'private' | 'group' | 'supergroup' | 'channel' }
  from?: { id: number | string; first_name?: string; username?: string }
  text?: string
  caption?: string
  entities?: Array<{ type: string; offset: number; length: number }>
  caption_entities?: Array<{ type: string; offset: number; length: number }>
  photo?: Array<{ file_id: string; file_size?: number; mime_type?: string }>
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number }
}

export type TelegramNormalizedUpdate = {
  /** 这一条在回复哪一条（原生 message id）；普通消息没有这个字段。 */
  replyToProviderMessageId?: string
  /** 被引用那条的原文（Telegram 随回复一起给）；来源角色查不到时也靠它。 */
  replyToProviderText?: string
  /** 被引用那条是不是本 bot 发的。 */
  replyToFromBot?: boolean
  eventKey: string
  messageKey: string
  conversationKey: string
  userKey: string
  userLabel?: string
  conversationKind: 'direct' | 'group' | 'channel'
  mentionedBot: boolean
  text?: string
  attachments?: ChannelVerifiedInboundAttachment[]
}

export const telegramApiBase = 'https://api.telegram.org'

export function splitTelegramText(text: string, maxUnits = 4096): string[] {
  const source = text.trim()
  if (!source) return []
  const result: string[] = []
  let current = ''
  let units = 0
  for (const part of source) {
    const width = part.length // JS string length is Telegram's UTF-16 unit metric.
    if (current && units + width > maxUnits) {
      result.push(current)
      current = ''
      units = 0
    }
    current += part
    units += width
  }
  if (current) result.push(current)
  return result
}

export function stableTelegramAttachment(input: { kind: 'image' | 'file'; fileId: unknown; name?: unknown; mimeType?: unknown; size?: unknown }): ChannelVerifiedInboundAttachment | null {
  if (typeof input.fileId !== 'string' || !input.fileId.trim() || input.fileId.length > 384) return null
  if (
    input.size !== undefined &&
    (typeof input.size !== 'number' || !Number.isSafeInteger(input.size) || input.size < 0 || input.size > 50 * 1024 * 1024)
  ) return null
  const sizeBytes = typeof input.size === 'number' ? input.size : undefined
  const mimeType = typeof input.mimeType === 'string' && input.mimeType.trim().length <= 255
    ? input.mimeType.trim()
    : input.kind === 'image' ? 'image/jpeg' : 'application/octet-stream'
  const name = typeof input.name === 'string' && input.name.trim().length <= 255 ? input.name.trim() : undefined
  return { kind: input.kind, stableRef: `telegram:file:${input.fileId}`, ...(name ? { name } : {}), mimeType, ...(sizeBytes === undefined ? {} : { sizeBytes }) }
}
