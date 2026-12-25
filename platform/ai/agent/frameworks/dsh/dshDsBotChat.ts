/**
 * Owner: platform/ai/agent/frameworks/dsh。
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

import { shouldLogFeedFrame } from './dshFeedLogging.ts'
import { CHANNEL_BOT_NAME, CHIEF_NAME } from './dshDsBotRoster.ts'
import { botTurnRunning, joinTurnBotTexts } from './dshDsBotTurn.ts'
import { startFreshPartViaHttpWaiting } from './dshFreshPartBeforeTask.ts'
import { runInBotLane } from './dshBotLane.ts'
import {
  createLateReplyWatcher,
  feedReconnectDelayMs,
  feedResumeQuery,
  noteChannelConversation,
  parseSseChunk
} from '@platform/channels/channelLateReplySource'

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

/** 频道侧交来的迟到回复投递入口（组合根注入；没有就只登记不发）。 */
let lateReplySink: ((event: { conversationKey: string; text: string; turnId: string }) => Promise<unknown>) | null = null
/**
 * 迟到回复这条链的日志出口。**必须接**：2026-12-13 排查「一轮只回开头一句」时，这条链从
 * 连接到 skip/ambiguous 一行都打不出来，事后分不清「没发生」和「没记」——沉默的接缝等于没有。
 */
let lateReplyLog: ((event: string, fields?: Record<string, unknown>) => void) | undefined
const lateReplyWatcher = createLateReplyWatcher({
  deliver: async (event) => {
    if (lateReplySink === null) return
    await lateReplySink(event)
  },
  log: (event, fields) => lateReplyLog?.(event, fields)
})
let feedStarted = false
let feedOrigin: string | null = null
let feedCookie: string | null = null

export function setLateReplySink(sink: (event: { conversationKey: string; text: string; turnId: string }) => Promise<unknown>): void {
  lateReplySink = sink
}

/** 进程内只落一条 soft-fence 日志（每次启动一条，不刷屏）。 */
let softFenceLogged = false

const DEFAULT_FIRST_RESPONSE_MS = 60_000
const DEFAULT_TOTAL_MS = 300_000
const DEFAULT_POLL_MS = 2_000

type BotMessage = { id?: string; role?: string; kind?: string; text?: string; seq?: number }

/** 页内最大的条目 seq（没有 seq 的老形态返回 0）。 */
function maxSeqOf(messages: readonly BotMessage[]): number {
  return messages.reduce((max, item) => (typeof item.seq === 'number' && Number.isInteger(item.seq) && item.seq > max ? item.seq : max), 0)
}

/** 最后一层的身份：优先 seq，其次 id；都没有返回 ''（老形态只能退回按条数判）。 */
function lastIdentityOf(messages: readonly BotMessage[]): string {
  const last = messages[messages.length - 1]
  if (last === undefined) return ''
  if (typeof last.seq === 'number' && Number.isInteger(last.seq)) return `seq:${last.seq}`
  if (typeof last.id === 'string' && last.id !== '') return `id:${last.id}`
  return ''
}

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
  // 迟到回复（feed）那条链与本端口共用一个日志出口：装配没给就如实留空，而不是假装记过。
  lateReplyLog = deps.log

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
        feedOrigin = base
        feedCookie = cookie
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
          deps.log?.('dsh.channel-bridge.tools-soft-fence', {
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
      const requestId = givenRequestId ?? newRequestId()
      return runInBotLane({ botId: bot.id, workKey: requestId, ...(deps.log === undefined ? {} : { log: (event, fields) => deps.log?.(event, fields) }) }, async () => {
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

      /**
       * 这一轮还在不在跑（`true`/`false`），或者这一版宿主根本不报（`null`）。
       * 读到非 200 或形状不对也当 `null`：判不了就退回旧行为，不许把「读不到」当成「跑完了」。
       */
      const readTurnRunning = async (): Promise<boolean | null> => {
        try {
          const response = await send('state', {})
          if (response.status !== 200) return null
          return botTurnRunning(unwrapEnvelope(await response.json().catch(() => ({}))), bot.id)
        } catch {
          return null
        }
      }

      // 每次频道任务前换干净 part（用户 2026-12-24）；忙就等当前轮结束，失败不落旧 part（2026-12-25）。
      const fresh = await startFreshPartViaHttpWaiting({
        base, cookie: headers ?? null, botId: bot.id, botName: bot.name, fetchImpl: deps.fetchImpl,
        now, sleep,
        ...(deps.log === undefined ? {} : { log: (event, fields) => deps.log?.(event, fields) })
      })
      if (fresh.state === 'not-started') return { ok: false, kind: 'send-failed', detail: `fresh-part-failed:${fresh.code}` }
      const freshSessionId = fresh.state === 'started' ? fresh.sessionId : undefined

      // 3) 记下发送前的消息条数作为基线，然后发
      // **基线按身份，不按条数**：ds-bot 的 chat 是分页的（一页条数有上限），
      // 会话变长后新回复进来会把最老的挤出，页内条数不变 ⇒ 按条数判会永远等不到（真机 300s 超时）。
      let baselineCount = 0
      let baselineSeq = 0
      let baselineLast = ''
      try {
        const before = await send('chat', { botId: bot.id })
        if (before.status === 401 || before.status === 403) return { ok: false, kind: 'auth-rejected', detail: `chat ${before.status}` }
        if (before.status === 200) {
          const baseMessages = extractMessages(unwrapEnvelope(await before.json().catch(() => ({}))))
          baselineCount = baseMessages.length
          baselineSeq = maxSeqOf(baseMessages)
          baselineLast = lastIdentityOf(baseMessages)
        }
      } catch {
        // 基线读不到就当空：后面按「出现试图侧消息」判断，仍能工作
      }

      const effectiveTimeout = givenTimeoutMs ?? totalMs
      try {
        const response = await send('send', { sessionId: freshSessionId ?? bot.id, text, requestId })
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
      let polls = 0
      /** 这一轮已经写出来的文本（还没结算时先留着，到点也交它）。 */
      let pendingText = ''
      let lastCount = baselineCount
      let lastSeq = baselineSeq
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
            polls += 1
            lastCount = messages.length
            lastSeq = maxSeqOf(messages)
            // ① 有 seq：只认「seq 比基线更大」的条目（条数不变也能识别）。
            const freshBySeq = baselineSeq > 0
              ? messages.filter((item) => typeof item.seq === 'number' && Number.isInteger(item.seq) && item.seq > baselineSeq)
              : []
            // ② 没有 seq 的老形态：条数变多或最后一条身份变化都算有新内容（退路，注释里写明）。
            const identityChanged = baselineLast !== '' && lastIdentityOf(messages) !== baselineLast
            // 没有 seq 的老形态：条数变多 → 取基线之后的全部（与旧行为一致）；
            // 条数不变但末条身份变了（满页挤出）→ 只取最后一条。
            const freshByShape = baselineSeq !== 0
              ? []
              : messages.length > baselineCount
                ? messages.slice(baselineCount)
                : identityChanged ? messages.slice(-1) : []
            const fresh = freshBySeq.length > 0 ? freshBySeq : freshByShape
            if (fresh.length > 0) {
              sawAny = true
              // 这一轮目前为止的**全部** bot 文本。一条 assistant 消息里的每个文字块在聊天页里
              // 各占一个气泡，读者该收到的是一整轮，不是第一段。
              const turnText = joinTurnBotTexts(fresh)
              if (turnText !== '') {
                const running = await readTurnRunning()
                if (running !== true) {
                  // 跑完了（false），或这一版宿主不报运行状态（null，退回旧行为）：交这一轮的全部文本。
                  noteChannelConversation({ sessionId: freshSessionId ?? bot.id, conversationKey })
                  ensureFeedStarted(deps)
                  return { ok: true, text: turnText }
                }
                // 还在跑：记下已有的，等它结算。提前返回不只是少一段正文——协调器会立刻在
                // `finally` 里 `endChannelTurn`，把这一轮的在飞登记（含被引用原文）一起销掉，
                // 于是同一轮后面才调的 `ask_bot` 读到 `material` 为 null。
                pendingText = turnText
              }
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
          if (pendingText !== '') {
            // 到点了这一轮还没结算：把已经写出来的交出去（并留下这一条），比整轮丢掉强；
            // 但如实记成「未结算」，别让下一处以为是干净的收尾。
            deps.log?.('dsh.channel-bridge.chat-deadline-unsettled', {
              polls, baselineSeq, lastSeq, ms: now() - startAt, chars: pendingText.length
            })
            noteChannelConversation({ sessionId: freshSessionId ?? bot.id, conversationKey })
            ensureFeedStarted(deps)
            return { ok: true, text: pendingText }
          }
          // 失败也要留下「这段时间里页面变了没」：条数、末条 seq、轮询次数。
          deps.log?.('dsh.channel-bridge.chat-timeout', {
            polls, baselineCount, baselineSeq, lastCount, lastSeq, ms: now() - startAt
          })
          return { ok: false, kind: 'timeout', detail: `${now() - startAt}ms` }
        }
        await sleep(pollMs)
      }
      })
    }
  }
}

/**
 * 订阅 ds-bot 的实时流（`GET /api/bot/feed`）——迟到回复的**事件源**。
 *
 * 不自起第二个连接、不轮询聊天记录：流里 `message` 事件带 `{ sessionId, item }`，
 * 由 `createLateReplyWatcher` 判断「是不是频道发起的会话、是不是同一 turn」。
 * 断线按 30 秒重连一次（只重连这一条流，不影响 dispatch）。
 */
function ensureFeedStarted(deps: DsBotChatDeps): void {
  if (feedStarted || feedOrigin === null) return
  feedStarted = true
  const origin = feedOrigin
  const cookie = feedCookie
  let lastEventId: string | null = null
  /** 上一次记过日志的帧数：帧日志只在**计数变化**时记，见 `shouldLogFeedFrame`。 */
  let lastLoggedFrameCount: number | null = null
  void (async () => {
    for (;;) {
      let endedCleanly = false
      try {
        const headers: Record<string, string> = cookie === null ? {} : { cookie }
        if (lastEventId !== null) headers['last-event-id'] = lastEventId
        const response = await deps.fetchImpl(`${origin}/api/bot/feed${feedResumeQuery(lastEventId)}`, { headers })
        deps.log?.('dsh.channel-late-reply-feed', { phase: 'connected', lastId: lastEventId ?? '' })
        if (response.body === null) throw new Error('feed-no-body')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) {
            // 服务端**主动轮换**（每 6 秒一次）也会走到这里：这是正常结束，不是断线。
            endedCleanly = true
            break
          }
          buffer += decoder.decode(value, { stream: true })
          const parsed = parseSseChunk(buffer)
          buffer = parsed.rest
          if (shouldLogFeedFrame(lastLoggedFrameCount, parsed.events.length)) {
            lastLoggedFrameCount = parsed.events.length
            deps.log?.('dsh.channel-late-reply-feed', { phase: 'frames', count: parsed.events.length, lastId: lastEventId ?? '' })
          }
          for (const event of parsed.events) {
            if (event.id !== undefined) lastEventId = event.id
            await lateReplyWatcher.onFeedEvent(event)
          }
        }
        deps.log?.('dsh.channel-late-reply-feed', { phase: 'rotated', lastId: lastEventId ?? '' })
      } catch (error) {
        deps.log?.('dsh.channel-late-reply-feed', {
          phase: 'failed',
          reason: error instanceof Error ? error.message : String(error),
          lastId: lastEventId ?? ''
        })
      }
      // 正常轮换立刻重连（带 after 补断档）；真错误才退避 30 秒。
      await new Promise<void>((resolve) => setTimeout(resolve, feedReconnectDelayMs({ endedCleanly })))
    }
  })()
}
