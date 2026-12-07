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

import { CHANNEL_BOT_NAME, CHIEF_NAME } from './bypassEmbedDsBotRoster'

export type DsBotChatFailureKind =
  | 'child-not-running'
  | 'auth-rejected'
  | 'bot-missing'
  | 'timeout'
  | 'send-failed'
  /** 这个会话不在允许列表里（空表 = 拒绝，与旧语义相反）。 */
  | 'not-allowed'
  /** 受限工具集没能生效：**fail-closed**，宁可不回，也不让公网入口驱动能跑命令的 bot。 */
  | 'tools-unrestricted'

export type DsBotChatResult =
  | { ok: true; text: string }
  | { ok: false; kind: DsBotChatFailureKind; detail?: string }

export type DsBotChatDeps = {
  /** 把子进程拉起来并给出带 token 的地址；复用现有 start() 的单飞（不会起第二个进程）。 */
  ensureChild: () => Promise<{ ok: true; url: string } | { ok: false; detail?: string }>
  /** 从 bot 存档读 { id, name }（chief 由它自建，名字就是 CHIEF_NAME）。 */
  readBots: () => Promise<ReadonlyArray<{ id: string; name: string; agentPreset?: string }>>
  fetchImpl: typeof fetch
  /** 目标 bot 名；缺省用主 Bot（小道童一卦）。 */
  botName?: string
  /** 允许列表：**空表即拒绝**。频道入站原语义是「空=允许所有」，这里反过来（安全红线）。 */
  isConversationAllowed: (conversationKey: string) => boolean
  /**
   * 受限工具集是否已生效（禁 bash/write/edit，只给只读）。
   *
   * 判据按 ds-bot 自己的规则：**bot 的 preset 是不是那个「只挂只读工具、不写 persona」的 preset**
   * （`roster.js:215-231`：prompt 装配里有 bot-identity 才 fits；带 persona 的 preset 会被拒）。
   * 所以这里检查目标 bot 的 `agentPreset === deps.restrictedPreset`，不是恒 true。
   */
  /**
   * 工具限制这一层的诚实声明（闭集）：
   * - 'enforced'                     受限 preset 真的生效时用；
   * - 'accepted-without-restriction' 用户 2026-12-06 拍 A：明知工具限不住（Host 级注册，preset 限不住），
   *                                  **这一层不是安全边界**；真正的边界是频道准入 + 工作目录隔离；
   * - 缺省                            未声明 → tools-unrestricted 拒绝（fail-closed）。
   */
  restrictedTools?: 'enforced' | 'accepted-without-restriction'
  log?: (event: string, fields?: Record<string, unknown>) => void
  /** 受限 preset 的 id；给了就按「bot 的 agentPreset 等于它」判，不给视为未受限（fail-closed）。 */
  restrictedPreset?: string
  /** 两段口径：先等首个响应，之后按「仍在跑」继续等到总时长上限。 */
  firstResponseMs?: number
  totalMs?: number
  pollMs?: number
  newRequestId?: () => string
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** 进程内只落一条 soft-fence 日志（每次启动一条，不刷屏）。 */
let softFenceLogged = false

const DEFAULT_FIRST_RESPONSE_MS = 60_000
const DEFAULT_TOTAL_MS = 300_000
const DEFAULT_POLL_MS = 2_000

type BotMessage = { id?: string; role?: string; kind?: string; text?: string }

/**
 * ds-bot 宿主桥的响应外层永远是 `{ ok, value }`（channel.js:135 `const ok = value => ({ ok: true, value })`）。
 * **不拆信封就会永远读到空**：2026-12-06 真机就是因此等满 300 秒超时（祖师爷早就答了）。
 */
export function unwrapEnvelope(payload: unknown): unknown {
  if (payload !== null && typeof payload === 'object' && 'ok' in (payload as Record<string, unknown>)) {
    const record = payload as Record<string, unknown>
    if (record.ok === true && record.value !== undefined) return record.value
  }
  return payload
}

/** 从 chat 的可能形状里取出消息数组（字段名容错；形状不对就返回空）。 */
function extractMessages(payload: unknown): BotMessage[] {
  if (payload === null || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>
  // 官方返回是 `{ sessionId, items, cursor }`（parts.js chatPage）→ items 为主路径，其余是容错。
  for (const key of ['items', 'messages', 'rows', 'entries']) {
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
    const text = typeof message.text === 'string' ? message.text : ''
    if (text.trim().length === 0) continue
    // 真条目是 `{ kind: 'user' | 'bot', text }`（真机上没有 role）。必须跳过 user，
    // 否则会把用户自己刚发的那句话当成回复。role 作为容错保留。
    if (message.kind === 'user') continue
    if (message.kind === 'bot') return text
    const role = typeof message.role === 'string' ? message.role : ''
    if (role === 'user') continue
    return text
  }
  return null
}

export function createDsBotChat(deps: DsBotChatDeps): {
  sendToDsBot: (input: {
    conversationKey: string
    text: string
    /** 指定 bot（缺省主 Bot）；频道线按映射传进来。 */
    botId?: string
    /** 幂等键：频道已有 dispatchId，重投递不会重发 prompt。 */
    requestId?: string
    /** 本条请求的总时长上限（缺省 60s）。 */
    timeoutMs?: number
  }) => Promise<DsBotChatResult>
} {
  const firstResponseMs = deps.firstResponseMs ?? DEFAULT_FIRST_RESPONSE_MS
  const totalMs = deps.totalMs ?? DEFAULT_TOTAL_MS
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
    async sendToDsBot({ conversationKey, text, botId, requestId: givenRequestId, timeoutMs: givenTimeoutMs }) {
      // 安全闸（架构师红线）：① 允许列表非空才生效，空表=拒绝；② 受限工具集未生效就 fail-closed。
      if (!deps.isConversationAllowed(conversationKey)) {
        return { ok: false, kind: 'not-allowed', detail: 'conversation not in allowlist' }
      }
      // 自动拉起：先试一次；失败再试一次（复用 start() 的单飞，不会起第二个进程）。
      // 两次都失败才是 child-not-running —— 频道那边看到它＝「拉起也失败了」，文案不会误导。
      let child = await deps.ensureChild()
      if (!child.ok) child = await deps.ensureChild()
      if (!child.ok) return { ok: false, kind: 'child-not-running', ...(child.detail === undefined ? {} : { detail: child.detail }) }

      // 1) 握手：跟随重定向，让网络栈收下会话票据
      let base: string
      let cookie: string | null = null
      try {
        const url = new URL(child.url)
        base = url.origin
        const handshake = await deps.fetchImpl(child.url, { method: 'GET' })
        if (!handshake.ok) {
          // 431 = 请求头过大（回环会话罐累积），与「凭据不对」分开，否则两种都会读成「登录失败」。
          return {
            ok: false, kind: 'auth-rejected',
            detail: handshake.status === 431 ? 'handshake 431 (headers too large)' : `handshake ${handshake.status}`
          }
        }
        const raw = typeof handshake.headers.getSetCookie === 'function' ? handshake.headers.getSetCookie()[0] ?? '' : ''
        cookie = raw.split(';')[0]?.trim() ?? null
        // Chromium 的会话罐会自己带上票据，所以拿不到 set-cookie 也不算失败；
        // 但真拿不到时仍带上一个空值会让服务端 401 → 归类 auth-rejected（下面统一判）。
        if (cookie === '') cookie = null
      } catch (error) {
        return { ok: false, kind: 'send-failed', detail: `handshake: ${error instanceof Error ? error.message : String(error)}` }
      }

      // 2) 目标 bot：缺省主 Bot；找不到就是 bot-missing（不是"没人回"）
      // 频道默认由「祖师爷」应答（用户 2026-12-05 定）；界面里用的仍是小道童一卦。
      const botName = deps.botName ?? CHANNEL_BOT_NAME
      const bots = await deps.readBots()
      const bot = (botId === undefined ? null : bots.find((candidate) => candidate.id === botId) ?? null)
        ?? bots.find((candidate) => candidate.name === botName)
        ?? null
      if (bot === null) return { ok: false, kind: 'bot-missing', detail: `bot ${botName}` }

      // 受限工具集：按 bot 的 preset 判（ds-bot 的规则就是「preset 决定工具集」，见文件头）。
      const policy = deps.restrictedTools
      let restrictedOk = false
      if (policy === 'accepted-without-restriction') {
        restrictedOk = true
        if (!softFenceLogged) {
          softFenceLogged = true
          deps.log?.('bypass-embed.channel-bridge.tools-soft-fence', {
            note: '用户 2026-12-06 拍 A：工具限不住（Host 级注册），这一层不是安全边界'
          })
        }
      } else if (policy === 'enforced') {
        restrictedOk = deps.restrictedPreset !== undefined
          ? (bot as { agentPreset?: string }).agentPreset === deps.restrictedPreset
          : false
      }
      if (!restrictedOk) {
        return { ok: false, kind: 'tools-unrestricted', detail: `preset ${(bot as { agentPreset?: string }).agentPreset ?? '(none)'}` }
      }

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
        if (before.status === 200) baseline = extractMessages(unwrapEnvelope(await before.json().catch(() => ({})))).length
      } catch {
        // 基线读不到就当 0：后面按"出现助手消息"判断，仍能工作
      }

      const requestId = givenRequestId ?? newRequestId()
      const effectiveTimeout = givenTimeoutMs ?? totalMs
      try {
        const response = await send('send', { sessionId: bot.id, text, requestId })
        if (response.status === 401 || response.status === 403) {
          return { ok: false, kind: 'auth-rejected', detail: `send ${response.status}` }
        }
        if (response.status !== 200) return { ok: false, kind: 'send-failed', detail: `send ${response.status}` }
        const body = (await response.json().catch(() => ({}))) as { ok?: unknown; code?: unknown; error?: { message?: unknown } }
        if (body.ok === false) {
          // 信封里的失败形状是 { ok:false, code }，没有 error.message——读错会把原因吞成 'send refused'。
          const message = typeof body.code === 'string'
            ? body.code
            : typeof body.error?.message === 'string' ? body.error.message : 'send refused'
          return { ok: false, kind: 'send-failed', detail: message }
        }
      } catch (error) {
        return { ok: false, kind: 'send-failed', detail: error instanceof Error ? error.message : String(error) }
      }

      // 4) 轮询直到出现新的助手消息，或超时
      // 两段：先等首个响应（firstResponse），出现了就按「仍在跑」延长到总时长上限。
      let sawAny = false
      const startAt = now()
      let firstDeadline = startAt + (givenTimeoutMs ?? firstResponseMs)
      const hardDeadline = startAt + (givenTimeoutMs === undefined ? totalMs : effectiveTimeout)
      for (;;) {
        try {
          const response = await send('chat', { botId: bot.id })
          if (response.status === 401 || response.status === 403) {
            return { ok: false, kind: 'auth-rejected', detail: `chat ${response.status}` }
          }
          if (response.status === 200) {
            const messages = extractMessages(unwrapEnvelope(await response.json().catch(() => ({}))))
            if (messages.length > baseline) {
              sawAny = true
              const reply = extractNewReply(messages.slice(baseline))
              if (reply !== null) return { ok: true, text: reply }
            }
          }
        } catch {
          // 轮询中的网络抖动不当失败：等下一次
        }
        if (now() >= firstDeadline && !sawAny && now() < hardDeadline) {
          // 还没有任何响应，但没到总上限：继续等（工具调用可能正在跑）
          firstDeadline = Math.min(hardDeadline, now() + firstResponseMs)
        }
        if (now() >= hardDeadline || (now() >= firstDeadline && !sawAny && firstDeadline === hardDeadline)) {
          return { ok: false, kind: 'timeout', detail: `${now() - startAt}ms` }
        }
        await sleep(pollMs)
      }
    }
  }
}
