/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 给频道路径用的**主进程内端口**：`sendToDsBot({ conversationKey, text })` ——
 * 对旁路里的某个 bot 说一句话，并把它的回复取回来。
 *
 * ## 为什么是主进程函数而不是渲染层 IPC
 *
 * 通道（Telegram/Slack/…）在主进程里跑，它需要的是「一句话进去、一句话出来」的调用，
 * 不是为了开一个视图。所以这里不经过 renderer，也不该让频道层去关心 WebContentsView。
 *
 * ## 一问一答的形状（按 ds-bot 自己的接口）
 *
 * ```
 * 取 cookie   GET <url>（跟随重定向，让网络栈收下会话票据）
 * 发送        POST /api/bot { endpoint:'send', payload:{ sessionId, text, requestId } }  ← 只表示"收下了"
 * 读回复      POST /api/bot { endpoint:'chat', payload:{ botId, cursor } } 轮询到出现新的助手消息
 * ```
 *
 * 关键判据是「这条 prompt 的回复到了」，而不是「send 返回了」——所以必须轮询。
 *
 * ## 五类失败必须分得开（频道层据此决定文案与是否重试）
 *
 * `child-not-running` / `auth-rejected` / `bot-missing` / `timeout` / `send-failed`。
 * **不含令牌**：所有 detail 只放状态码与阶段名。
 *
 * ## 未核（如实）
 *
 * `chat` 的返回体形状是按 ds-bot 客户端 bundle 的字段名推断的（messages/rows/items + role/text + id/cursor），
 * 这里对三种形状都做容错；**真机一次往返还没跑过**，所以这一段标「未验证」，首次真机若形状不符，
 * 只需改 `extractNewReply` 一处。
 */

import { CHIEF_NAME } from './bypassEmbedDsBotRoster'

export type DsBotChatFailureKind =
  | 'child-not-running'
  | 'auth-rejected'
  | 'bot-missing'
  | 'timeout'
  | 'send-failed'

export type DsBotChatResult =
  | { ok: true; text: string }
  | { ok: false; kind: DsBotChatFailureKind; detail?: string }

export type DsBotChatDeps = {
  /** 把子进程拉起来并给出带 token 的地址；复用现有 start() 的单飞（不会起第二个进程）。 */
  ensureChild: () => Promise<{ ok: true; url: string } | { ok: false; detail?: string }>
  /** 从 bot 存档读 { id, name }（chief 由它自建，名字就是 CHIEF_NAME）。 */
  readBots: () => Promise<ReadonlyArray<{ id: string; name: string }>>
  fetchImpl: typeof fetch
  /** 目标 bot 名；缺省用主 Bot（小道童一卦）。 */
  botName?: string
  timeoutMs?: number
  pollMs?: number
  newRequestId?: () => string
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_POLL_MS = 2_000

type BotMessage = { id?: string; role?: string; text?: string }

/** 从 chat 的可能形状里取出消息数组（字段名容错；形状不对就返回空）。 */
function extractMessages(payload: unknown): BotMessage[] {
  if (payload === null || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>
  for (const key of ['messages', 'rows', 'items', 'entries']) {
    const value = record[key]
    if (Array.isArray(value)) return value.filter((item): item is BotMessage => item !== null && typeof item === 'object')
  }
  return []
}

/** 从「新出现的消息」里取最后一条模型侧文本；没有就 null。 */
export function extractNewReply(messages: readonly BotMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    const role = typeof message.role === 'string' ? message.role : ''
    const text = typeof message.text === 'string' ? message.text : ''
    if (text.trim().length === 0) continue
    if (role === 'user') continue
    return text
  }
  return null
}

export function createDsBotChat(deps: DsBotChatDeps): {
  sendToDsBot: (input: { conversationKey: string; text: string }) => Promise<DsBotChatResult>
} {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const newRequestId = deps.newRequestId ?? (() => `channel-${now()}-${Math.random().toString(36).slice(2, 8)}`)

  const post = async (base: string, cookie: string, endpoint: string, payload: unknown): Promise<Response> =>
    deps.fetchImpl(`${base}/api/bot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ endpoint, payload })
    })

  return {
    async sendToDsBot({ text }) {
      const child = await deps.ensureChild()
      if (!child.ok) return { ok: false, kind: 'child-not-running', ...(child.detail === undefined ? {} : { detail: child.detail }) }

      // 1) 握手：跟随重定向，让网络栈收下会话票据
      let base: string
      let cookie: string | null = null
      try {
        const url = new URL(child.url)
        base = url.origin
        const handshake = await deps.fetchImpl(child.url, { method: 'GET' })
        if (!handshake.ok) return { ok: false, kind: 'auth-rejected', detail: `handshake ${handshake.status}` }
        const raw = typeof handshake.headers.getSetCookie === 'function' ? handshake.headers.getSetCookie()[0] ?? '' : ''
        cookie = raw.split(';')[0]?.trim() ?? null
        // Chromium 的会话罐会自己带上票据，所以拿不到 set-cookie 也不算失败；
        // 但真拿不到时仍带上一个空值会让服务端 401 → 归类 auth-rejected（下面统一判）。
        if (cookie === '') cookie = null
      } catch (error) {
        return { ok: false, kind: 'send-failed', detail: `handshake: ${error instanceof Error ? error.message : String(error)}` }
      }

      // 2) 目标 bot：缺省主 Bot；找不到就是 bot-missing（不是"没人回"）
      const botName = deps.botName ?? CHIEF_NAME
      const bots = await deps.readBots()
      const bot = bots.find((candidate) => candidate.name === botName) ?? null
      if (bot === null) return { ok: false, kind: 'bot-missing', detail: `bot ${botName}` }

      const headers = cookie === null ? undefined : cookie
      const send = async (endpoint: string, payload: unknown): Promise<Response> => {
        if (headers === undefined) {
          return deps.fetchImpl(`${base}/api/bot`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ endpoint, payload })
          })
        }
        return post(base, headers, endpoint, payload)
      }

      // 3) 记下发送前的消息条数作为基线，然后发
      let baseline = 0
      try {
        const before = await send('chat', { botId: bot.id })
        if (before.status === 401 || before.status === 403) return { ok: false, kind: 'auth-rejected', detail: `chat ${before.status}` }
        if (before.status === 200) baseline = extractMessages((await before.json().catch(() => ({}))) as unknown).length
      } catch {
        // 基线读不到就当 0：后面按"出现助手消息"判断，仍能工作
      }

      const requestId = newRequestId()
      try {
        const response = await send('send', { sessionId: bot.id, text, requestId })
        if (response.status === 401 || response.status === 403) {
          return { ok: false, kind: 'auth-rejected', detail: `send ${response.status}` }
        }
        if (response.status !== 200) return { ok: false, kind: 'send-failed', detail: `send ${response.status}` }
        const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
        if (body.ok === false) {
          const message = typeof body.error?.message === 'string' ? body.error.message : 'send refused'
          return { ok: false, kind: 'send-failed', detail: message }
        }
      } catch (error) {
        return { ok: false, kind: 'send-failed', detail: error instanceof Error ? error.message : String(error) }
      }

      // 4) 轮询直到出现新的助手消息，或超时
      const deadline = now() + timeoutMs
      for (;;) {
        try {
          const response = await send('chat', { botId: bot.id })
          if (response.status === 401 || response.status === 403) {
            return { ok: false, kind: 'auth-rejected', detail: `chat ${response.status}` }
          }
          if (response.status === 200) {
            const messages = extractMessages((await response.json().catch(() => ({}))) as unknown)
            if (messages.length > baseline) {
              const reply = extractNewReply(messages.slice(baseline))
              if (reply !== null) return { ok: true, text: reply }
            }
          }
        } catch {
          // 轮询中的网络抖动不当失败：等下一次
        }
        if (now() >= deadline) return { ok: false, kind: 'timeout', detail: `${timeoutMs}ms` }
        await sleep(pollMs)
      }
    }
  }
}
