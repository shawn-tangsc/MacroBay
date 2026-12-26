/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 端口的 host 桥传输层：DSH 嵌在窗口里那一套 **host 桥接口**，不是 `/v1` 那套独立 HTTP 通道。
 *
 * 依据（安装包 `src/host/channel.js`）：宿主桥是 `POST /api/bot { endpoint, payload }`，
 * 端点是 `send`（`{ sessionId, text, requestId }`）与 `chat`（`{ botId, cursor, steps }`）。
 * 真机 2026-12-05：`/v1/bots/{id}/messages` 打到 host 端口回 **405**——那是另一套要单独起的服务，
 * 不是这条路。
 *
 * ## 每一跳都必须有上限（用户 2026-12-08 05:2x）
 *
 * 真机现场：运行 `21:26:27` 建好、子进程 `21:26:28` 才被拉起、`21:26:30` 才 ready；
 * 第一条真实消息就在这个窗口里发出去，而**发送那一跳没有信号也没有超时**。宿主收下连接却
 * 永不应答时，`postMessage` 永远不返回 → 端口永远等它 → io 停在 `inflight`、运行停在 `running`
 * 47 分钟，读者在 Harness 里看不到任何对话。所以握手（`ensureCookie`）、读基线、`send`、
 * 轮询 `chat` 每一跳都压 `hopTimeoutMs`，到点落**具名码**：
 * `dsh-read-timeout`（读基线/轮询）与 `dsh-send-timeout`（发送）。
 *
 * ## 地址未就绪不许发
 *
 * 地址解析改成三态（`DshEnsureOutcome`）：`not-ready` 时**一个请求都不发**，直接落 `dsh-not-ready`
 * 交给上层重试——把一条还没进 bot 的消息说成「模型调用超时」是误导（用户 2026-12-08 的抱怨就在这里）。
 *
 * ## 终态判据：**降级判据，已明确标注**
 *
 * `/v1` 那套有 run 视图（`status`）与 run SSE；host 桥的 `chat` **没有**任何「这一轮跑完没有」的字段
 * （items 只有 `{ kind:'text', text, time, step, seq, turn }`）。所以这里用的是**降级判据**：
 *
 * 1. 发送前记下 `chat` 的基线（已有条目数 + 最大 seq）；
 * 2. 轮询 `chat`，直到**基线之后出现了 bot 文本**；
 * 3. 且**连续两次轮询没有新增条目** → 认为这一轮结束，取基线之后的全部 bot 文本；
 * 4. 硬超时由端口给（watchdog 与业务超时都在端口那一侧）。
 *
 * 这条判据的代价写清楚：模型若在同一次回复里停超过一个轮询间隔再继续输出，会被提前判完成。
 * 因此每次走这条降级路径都打一行 `dsh-terminal-heuristic` 日志（调用方据此知道「这次不是结构信号」）。
 */
import type { DshInvocationTransport } from './dshInvocationPort'
import { runProgressOf } from './dshRunProgress'
import type { DshEnsureOutcome } from './dshEnsureRunning'
import type { DshRunSnapshot, DshRunStatus } from './dshInvocationOutcome'

const STATUSES: readonly DshRunStatus[] = ['queued', 'running', 'completed', 'stopped', 'failed']

/** 每一跳的默认上限：握手/读基线/发送/轮询都不许无限等。 */
export const dshHopPolicy = Object.freeze({ hopTimeoutMs: 15_000 })

/**
 * 发送前一行诊断（用户 2026-12-08：查不出「消息到底发没发出去」）。
 * `endpoint` 只留 origin——token 在 query 里，**不进日志**。
 */
export type DshSendEvent = Readonly<{
  botId: string
  sessionId: string
  /** 从进 `postMessage` 到真正发出这条消息（含冷启动等待）用了多久。 */
  readyMs: number
  endpoint?: string
  /** `sending` = 请求就要发出去的那一行（挂住时唯一留下的痕迹）。 */
  state: 'sending' | 'sent' | 'failed'
  code?: string
  /**
   * **我们自己**要发的头：只有名字与字节数，**值不进日志**。
   *
   * 用户 2026-12-08 06:0x：431 的真正内容不在这里——它来自 Chromium 会话罐自动附上的 Cookie，
   * 罐里那 16 KB 我们看不到也数不到。所以这一行回答的是「我们这一侧发了什么」，
   * 再加上 `credentials` 说明罐有没有参与。
   */
  headers?: readonly Readonly<{ name: string; bytes: number }>[]
  credentials?: 'omit' | 'include'
}>

/** `/api/bot` 的信封：`{ ok, value }` 或 `{ ok:false, error:{ code, message } }`。 */
function envelopeOf(value: unknown): Readonly<{ ok: true; value: unknown } | { ok: false; code: string; message?: string }> {
  if (value === null || typeof value !== 'object') return { ok: false, code: 'dsh-envelope-invalid' }
  const record = value as Record<string, unknown>
  if (record.ok === true) return { ok: true, value: record.value }
  const error = record.error as Record<string, unknown> | undefined
  const code = typeof error?.code === 'string' ? error.code : 'dsh-envelope-invalid'
  const message = typeof error?.message === 'string' ? error.message : undefined
  return { ok: false, code, ...(message === undefined ? {} : { message }) }
}

/** `chat` 的一页：`{ sessionId, items, cursor }`；items 里 `kind === 'bot'` 的才是助手文本。 */
export function botTextsOf(page: unknown): readonly Readonly<{ seq: number; turn?: number; text: string }>[] {
  const items = (page as { items?: unknown } | undefined)?.items
  if (!Array.isArray(items)) return []
  const out: { seq: number; turn?: number; text: string }[] = []
  for (const item of items) {
    const record = item as Record<string, unknown>
    if (record.kind !== 'bot' || typeof record.text !== 'string' || record.text.trim() === '') continue
    const seq = typeof record.seq === 'number' && Number.isInteger(record.seq) ? record.seq : 0
    out.push({ seq, ...(typeof record.turn === 'number' ? { turn: record.turn } : {}), text: record.text })
  }
  return out
}

/**
 * 一轮对话的基线（**按 seq，不按条数**）。
 *
 * 2026-12-06 真机：`chat` 一页最多 60 条，满页之后新回答会把最老的一条挤出去，**页内 bot 行数不变**。
 * 拿条数当基线就永远看不到新文本：酉鸡 Q1 明明 1.1 秒就答完了，端口白等 120 秒 watchdog 判超时，
 * 界面还显示「模型输出格式不符合要求」。基线因此改记「发送时页内最大的 seq」，
 * 判定只看「有没有 seq 更大的 bot 文本」；条数只用来判两次轮询之间有没有变化。
 */
type ChatState = { baselineCount: number; baselineSeq: number; stablePolls: number; lastMaxSeq: number }

/** 页内最大的条目 seq；没有 seq 就返回 0（老形态，退回按条数判）。 */
function maxSeqOf(texts: readonly Readonly<{ seq: number }>[]): number {
  return texts.reduce((max, item) => (Number.isInteger(item.seq) && item.seq > max ? item.seq : max), 0)
}

/**
 * 到点被我们自己那条 `AbortSignal.timeout` 掐掉（不是调用方自己取消）。
 *
 * 判据是**那条信号真的被触发了**，不是去猜错误名：底层实现（Electron 的 `net.fetch` 与节点
 * `fetch`）中止时抛出来的东西并不统一，靠 `error.name` 认会漏。
 */
function isTimeoutAbort(error: unknown, timeoutSignal: AbortSignal, callerSignal: AbortSignal | undefined): boolean {
  if (callerSignal?.aborted === true) return false
  if (timeoutSignal.aborted) return true
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

/** 响应片段里的凭据一律抹掉（query 里的令牌、票据对），只留「回了什么形状」。 */
function redactSecrets(text: string): string {
  return text
    .replace(/token=[^&\s"']+/gi, 'token=***')
    // 票据是「长名字 = 长值」这一形状：按形状抹，不按前缀写死（前缀会变）。
    .replace(/[A-Za-z0-9_-]{20,}=[A-Za-z0-9._-]{8,}/g, '***=***')
}

/** 诊断用的响应片段：压成一行、抹掉凭据、最多 200 字符（信封不合法时要能看出回的是什么）。 */
function snippetOf(text: string): string {
  return redactSecrets(text.replace(/\s+/g, ' ').trim()).slice(0, 200)
}

const byteSizeOf = (value: string): number => new TextEncoder().encode(value).length

type EndpointOk = Readonly<{ ok: true; url: string }>
type EndpointFailed = Readonly<{ ok: false; code: 'dsh-unavailable' | 'dsh-not-ready'; detail?: string }>
export function createDshHttpTransport(input: Readonly<{
  /** 固定 url（旧形态，测试用）。真正接线用下面的 `resolveEndpoint`。 */
  url?: string
  /**
   * **按需拿地址**：每次真要用 DSH 之前调它（调用方内部应接 `dshProcess.start()`，
   * 那是幂等的：ready 直接返回、起中返回同一个 promise）。三态见 `DshEnsureOutcome`：
   * 拿不到地址就具名失败（`dsh-unavailable` / `dsh-not-ready`），**不静默退回旧链路**。
   *
   * 用户 2026-12-05：不该要求他每次启动应用都手动点开「AI（直连）」才让 DSH 起来。
   */
  resolveEndpoint?: () => Promise<DshEnsureOutcome> | DshEnsureOutcome
  fetchImpl: typeof fetch
  /** 每一跳（握手 / 读基线 / 发送 / 轮询）的上限；默认 15s。 */
  hopTimeoutMs?: number
  /** 降级判据的日志出口（每次 invoke 只打一行）。 */
  onHeuristic?: (fields: Readonly<{ mode: 'chat-poll'; stablePolls: number }>) => void
  /** 发送前一行诊断：发到哪个 bot / 会话、等了多久、成没成、失败码。 */
  onSend?: (event: DshSendEvent) => void
  /**
   * 读回「这一次 DSH 实例发给我的那张票」（`dsh-auth-*`）。
   *
   * 为什么需要：token 换 cookie 的响应是 **303 + Set-Cookie**，而两条真机路径都读不到这个头——
   * Chromium 把 `Set-Cookie` 列为 forbidden response header（`net.fetch` 里 `get('set-cookie')`
   * 给 null），而跟随重定向后拿到的是 SPA 那个 200 的响应头。于是 `cookie` 一直是 `undefined`，
   * 请求只能靠会话罐：罐里是上一次 DSH 实例的票 → 401（2026-12-08 全天分析空白）。
   *
   * 主进程能从会话里读回它（`session.cookies.get({ url })`），交给这里按 origin 取最新一张。
   * 不注入口时退回原行为（只认 set-cookie 头），用例与离线脚本逐字不变。
   */
  readAuthCookie?: (url: string) => Promise<string | undefined>
  /**
   * 「首次 401 → 重建凭据 → 重试」的那一行诊断（用户 2026-12-08 要求日志里能看出这三步）。
   * `resolved` 说明重建后拿没拿到新票；`retried` 是第二次的状态码类别。
   */
  onAuthRetry?: (fields: Readonly<{
    origin: string
    first: 'unauthorized' | 'forbidden'
    ticketRebuilt: boolean
    second?: number
  }>) => void
}>): DshInvocationTransport {
  const hopTimeoutMs = input.hopTimeoutMs ?? dshHopPolicy.hopTimeoutMs
  let cookie: string | undefined
  let explicitCookieFor: string | undefined
  /** 已经为哪个 origin 走过握手；`401` 时清掉它，重走一次（DSH 重启换票）。 */
  let handshakedOrigin: string | undefined
  const now = () => Date.now()

  /** 每次用之前拿地址：三态直接透传，**未就绪不发任何请求**。 */
  const endpointOf = async (): Promise<EndpointOk | EndpointFailed> => {
    if (input.resolveEndpoint === undefined) {
      if (input.url === undefined || input.url === '') return { ok: false, code: 'dsh-unavailable', detail: 'endpoint-unset' }
      return { ok: true, url: input.url }
    }
    let outcome: DshEnsureOutcome
    try {
      outcome = await input.resolveEndpoint()
    } catch (error) {
      return { ok: false, code: 'dsh-unavailable', detail: error instanceof Error ? error.message : String(error) }
    }
    if (outcome.state === 'ready') return { ok: true, url: outcome.url }
    if (outcome.state === 'not-ready') return { ok: false, code: 'dsh-not-ready', detail: `waited ${outcome.waitedMs}ms` }
    return { ok: false, code: 'dsh-unavailable', detail: outcome.reason }
  }

  /** 最近一次 `/api/bot` 请求我们这一侧发了什么头（诊断用，只有名字与字节数）。 */
  let lastDigest: Readonly<{
    headers: readonly Readonly<{ name: string; bytes: number }>[]
    credentials: 'omit' | 'include'
  }> | undefined
  const chats = new Map<string, ChatState>()
  const loggedHeuristic = new Set<string>()

  const ensureCookie = async (url: string, force = false): Promise<void> => {
    const origin = new URL(url).origin
    if (!force && cookie !== undefined && explicitCookieFor === origin) return
    if (!force && cookie === undefined && handshakedOrigin === origin) return
    handshakedOrigin = origin
    try {
      /**
       * **这一跳必须带罐（`include`）**：token 换 cookie 的 Set-Cookie 只有被会话收下，
       * 才读得回来（Chromium 不把 `Set-Cookie` 交给 JS）。发请求那一跳仍然不带罐（见 `send`），
       * 所以罐里堆到 16 KB 也不会把 `/api/bot` 的请求头撑爆（431）。
       */
      const response = await input.fetchImpl(url, {
        method: 'GET',
        credentials: 'include',
        signal: AbortSignal.timeout(hopTimeoutMs)
      })
      const raw = response.headers.get('set-cookie') ?? ''
      let pair = raw.split(';')[0]?.trim() ?? ''
      if (!pair.includes('=') && input.readAuthCookie !== undefined) {
        pair = (await input.readAuthCookie(url))?.trim() ?? ''
      }
      if (pair.includes('=')) {
        cookie = pair
        explicitCookieFor = origin
      } else {
        // 读不到票就**不要留着上一只实例的票**：带着旧票发过去只会被 401，而且没人知道是旧的。
        cookie = undefined
        explicitCookieFor = undefined
      }
    } catch {
      // 拿不到票不等于没凭据：发送那一跳还有一次「带罐」的兜底（`include`）。
    }
  }

  const post = async (
    endpoint: string,
    payload: Record<string, unknown>,
    options: Readonly<{ signal?: AbortSignal; timeoutMs?: number }> = {}
  ): Promise<Readonly<{ ok: boolean; value: unknown; code?: string; message?: string }>> => {
    const resolved = await endpointOf()
    if (!resolved.ok) {
      return { ok: false, value: undefined, code: resolved.code, ...(resolved.detail === undefined ? {} : { message: resolved.detail }) }
    }
    const url = resolved.url
    await ensureCookie(url)
    const origin = new URL(url).origin
    // 每一跳都有自己的上限：宿主收下连接却永不应答时，不许把整条调用挂在这里。
    const timeout = AbortSignal.timeout(options.timeoutMs ?? hopTimeoutMs)
    const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout])
    /**
     * 只发必要的头：`content-type` + 我们自己握手拿到的那一张票。罐不参与（见下）。
     * **每次都现建**：401 后重走握手会换一张票，缓存这份头就等于重发旧票。
     */
    const headersOf = (): Record<string, string> => ({
      'content-type': 'application/json',
      ...(cookie === undefined ? {} : { cookie })
    })
    const send = (credentials: RequestCredentials): Promise<Response> =>
      input.fetchImpl(`${origin}/api/bot`, {
        method: 'POST',
        headers: headersOf(),
        body: JSON.stringify({ endpoint, payload }),
        credentials,
        signal
      })
    const digestOf = (): readonly Readonly<{ name: string; bytes: number }>[] =>
      Object.entries(headersOf()).map(([name, value]) => ({ name, bytes: byteSizeOf(name) + byteSizeOf(value) + 2 }))
    let response: Response
    try {
      /**
       * 手里有票就 **omit**：Chromium 的会话罐按**域名**累积（同一台 127.0.0.1 上每次 DSH 启动都留下
       * 一条新票，端口变化并不区分它们），现场堆到 71 条、约 16 KB，服务端直接回 431。
       * 手里没票时才让罐参与一次（`include`）——这一次是兜底，失败会具名。
       */
      response = await send(cookie === undefined ? 'include' : 'omit')
      if (response.status === 401 || response.status === 403) {
        /**
         * 401 只有两种可能：这张票属于上一个实例（DSH 重启换了 token），或者罐里的票过期。
         * 两种都靠「重建一次凭据 + 重试一次」解决——2026-12-08 那次全天 401 就是没人重走过。
         *
         * 聊天通、分析不通正是这个形状：聊天走嵌入视图那个会话分区（每次 loadURL 都带 token 换了新票），
         * 分析走主进程这条默认会话（罐里是旧票）。**只重试一次**：再失败就是真的凭据问题，
         * 仍报 `dsh-unauthorized`（用户 2026-12-08 的口径：不许吞成超时/空回答）。
         */
        const first = response.status === 403 ? 'forbidden' as const : 'unauthorized' as const
        cookie = undefined
        explicitCookieFor = undefined
        await ensureCookie(url, true)
        const rebuilt = cookie !== undefined
        response = await send(cookie === undefined ? 'include' : 'omit')
        if ((response.status === 401 || response.status === 403) && cookie !== undefined) {
          response = await send('include')
        }
        input.onAuthRetry?.({ origin, first, ticketRebuilt: rebuilt, second: response.status })
      }
    } catch (error) {
      const code = isTimeoutAbort(error, timeout, options.signal) ? 'dsh-hop-timeout' : 'dsh-transport-error'
      return { ok: false, value: undefined, code, message: error instanceof Error ? error.message : String(error) }
    }
    const digest = digestOf()
    lastDigest = { headers: digest, credentials: cookie === undefined ? 'include' : 'omit' }
    if (response.status === 431) {
      // 请求头过大：与「凭据不对」是两回事（重试前该清掉过大的头，不是去设置里改密钥）。
      return { ok: false, value: undefined, code: 'dsh-handshake-headers-too-large', message: `http 431 (sent ${digest.reduce((sum, entry) => sum + entry.bytes, 0)} bytes)` }
    }
    if (response.status === 405) return { ok: false, value: undefined, code: 'http-405' }
    if (response.status === 401 || response.status === 403) return { ok: false, value: undefined, code: 'dsh-unauthorized' }
    if (response.status === 404) return { ok: false, value: undefined, code: 'dsh-route-not-found' }
    // 信封解析失败时必须留下「回了什么」：状态码 + 前 200 字符（抹掉凭据），否则永远只有一个 `envelope-invalid`。
    const raw = await response.text().catch(() => '')
    let body: unknown
    try {
      body = raw === '' ? undefined : JSON.parse(raw)
    } catch {
      body = undefined
    }
    const envelope = envelopeOf(body)
    const failureMessage = `http ${response.status}: ${snippetOf(raw)}`
    return envelope.ok
      ? { ok: true, value: envelope.value }
      : {
        ok: false, value: undefined, code: envelope.code,
        // 服务端**说清楚了**就原样留着（`bot/refused` 那句是它能给的全部信息）；
        // 只有「信封本身不合法」才把状态码与片段接上去，否则永远查不出回的是什么。
        message: envelope.code === 'dsh-envelope-invalid'
          ? failureMessage
          : (envelope.message ?? failureMessage)
      }
  }

  const readChat = async (botId: string): Promise<unknown> => {
    const page = await post('chat', { botId })
    return page.ok ? page.value : undefined
  }

  const failureSnapshot = (runId: string, code: string, message?: string): DshRunSnapshot => ({
    runId,
    status: 'failed',
    error: { code, ...(message === undefined ? {} : { message }) }
  })

  return Object.freeze({
    async postMessage({ botId, sessionId, text, idempotencyKey }) {
      const startedAt = now()
      const target = sessionId ?? botId
      const resolved = await endpointOf()
      if (!resolved.ok) {
        input.onSend?.({ botId, sessionId: target, readyMs: now() - startedAt, state: 'failed', code: resolved.code })
        return { status: 0, runId: botId, replayed: false, snapshot: failureSnapshot(botId, resolved.code, resolved.detail) }
      }
      const origin = new URL(resolved.url).origin
      /**
       * 发送前先记基线：这一轮新出现的 bot 文本才属于这次调用。
       *
       * 基线读不到就**不许发**：`readRun` 会把页里所有旧回答当成这一轮的输出——
       * 那比失败更糟（一次假成功，模型没干活却有一条「成品」）。拿不到边界就具名失败。
       */
      // **发送前先落一行意图**（用户 2026-12-08 06:0x：挂住时日志里什么都没有，查不出卡在哪一步）。
      input.onSend?.({
        botId, sessionId: target, readyMs: now() - startedAt, endpoint: origin, state: 'sending',
        credentials: cookie === undefined ? 'include' : 'omit',
        headers: [
          { name: 'content-type', bytes: byteSizeOf('content-type') + byteSizeOf('application/json') + 2 },
          ...(cookie === undefined ? [] : [{ name: 'cookie', bytes: byteSizeOf('cookie') + byteSizeOf(cookie) + 2 }])
        ]
      })
      const baseline = await post('chat', { botId })
      if (!baseline.ok) {
        // 基线读不到就不发（理由见上）。码要保留原始的：405/401 比一句「读超时」有用得多，
        // 只有真到点才换成 `dsh-read-timeout`。
        const code = baseline.code === 'dsh-hop-timeout' ? 'dsh-read-timeout' : (baseline.code ?? 'dsh-read-timeout')
        input.onSend?.({
          botId, sessionId: target, readyMs: now() - startedAt, endpoint: origin, state: 'failed', code,
          ...(lastDigest === undefined ? {} : { headers: lastDigest.headers, credentials: lastDigest.credentials })
        })
        return { status: 0, runId: botId, replayed: false, snapshot: failureSnapshot(botId, code, baseline.message) }
      }
      const baselineCount = botTextsOf(baseline.value).length
      const baselineSeq = maxSeqOf(botTextsOf(baseline.value))
      chats.set(botId, { baselineCount, baselineSeq, stablePolls: 0, lastMaxSeq: baselineSeq })
      // `sessionId` 是 startFreshPart 之后的那条新 part；缺省仍发到 bot 的当前前台 part。
      // send 只接受这三样：SESSION / TEXT / REQUEST-ID。**不要加 allowedTools**：DSH 的 prompt
      // 契约没有工具字段（`SessionPromptRequest` 只有这四件事），工具集按 bot 预设/能力定。
      const sent = await post('send', { sessionId: sessionId ?? botId, text, requestId: idempotencyKey })
      if (!sent.ok) {
        const code = sent.code === 'dsh-hop-timeout' ? 'dsh-send-timeout' : (sent.code ?? 'dsh-send-failed')
        input.onSend?.({ botId, sessionId: target, readyMs: now() - startedAt, endpoint: origin, state: 'failed', code })
        return { status: 0, runId: botId, replayed: false, snapshot: failureSnapshot(botId, code, sent.message) }
      }
      input.onSend?.({
        botId, sessionId: target, readyMs: now() - startedAt, endpoint: origin, state: 'sent',
        ...(lastDigest === undefined ? {} : { headers: lastDigest.headers, credentials: lastDigest.credentials })
      })
      return { status: 202, runId: botId, replayed: false, snapshot: { runId: botId, status: 'running' } }
    },

    async startFreshPart({ botId, signal }) {
      const resolved = await endpointOf()
      if (!resolved.ok) return { ok: false, code: 'dsh-unavailable' }
      let sent
      try {
        // 只换 part：manual + clean 是 ds-bot 的「新会话不带上一条」入口，不删任何东西。
        sent = await post('new-part', { botId, manual: true, clean: true }, { signal, timeoutMs: 10_000 })
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError'
        const code = aborted
          ? (signal?.aborted === true ? 'dsh-new-part-aborted' : 'dsh-new-part-timeout')
          : 'dsh-new-part-failed'
        return { ok: false, code, message: error instanceof Error ? error.message : String(error) }
      }
      if (!sent.ok) {
        return {
          ok: false,
          code: sent.code === 'dsh-hop-timeout' ? 'dsh-new-part-timeout' : (sent.code ?? 'dsh-new-part-failed'),
          ...(sent.message === undefined ? {} : { message: sent.message })
        }
      }
      const sessionId = (sent.value as { sessionId?: unknown } | undefined)?.sessionId
      if (typeof sessionId !== 'string' || sessionId === '') return { ok: false, code: 'dsh-new-part-invalid' }
      return { ok: true, sessionId }
    },

    /**
     * 进度信号（2026-12-08）：run 视图没有单独的事件流，用**会话里 bot 文本的总量**当进度。
     *
     * `events` = 已落库的 bot 文本条数；`usage` = 这些文本的总字符数（`turnPort.outputChars`
     * 依赖这个字符数语义，绝不混入 token）。流式输出时字符数会持续增长 ⇒ watchdog 的
     * `lastActivity` 能真刷新，不会再把「一轮正常跑了 40 秒」误判成卡死（原来 readProgress
     * 根本没实现，120 秒就成了任何一轮的绝对上限）。
     *
     * `steps`/`tokens` 另给：长推理/工具调用期间 chat 没有 bot 正文，但 DSH `run-stats`
     * 的 `sessionStats.steps` 与 `tokenUsage` 已经在 step 结算时推进，看门狗据此知道这一轮在动。
     */
    async readProgress(runId) {
      const resolved = await endpointOf()
      if (!resolved.ok) return undefined
      const page = await readChat(runId)
      const texts = botTextsOf(page)
      // 长推理/工具调用期间 chat 没有 bot 正文；DSH 的 run-stats（steps/turns/token）照样在推进。
      // 拿不到 run-stats 就当没有这项，退回只看正文的原判据。
      const stats = await post('run-stats', { botId: runId }, { timeoutMs: 2_000 })
      return runProgressOf({ texts, stats: stats.ok ? stats.value : undefined })
    },

    async readRun(runId) {
      const resolved = await endpointOf()
      if (!resolved.ok) return { runId, status: 'stopped', error: { code: resolved.code } }
      const page = await readChat(runId)
      const texts = botTextsOf(page)
      // 没有基线就没有「这一轮从哪开始」：只能算还没结果，**绝不许**把旧回答当成本轮输出。
      const state = chats.get(runId)
      if (state === undefined) return { runId, status: 'running' }
      // 有 seq 就按 seq 取（满页也看得见新回答）；整页都没有 seq 的老形态才退回按条数切。
      const fresh = state.baselineSeq > 0
        ? texts.filter((item) => item.seq > state.baselineSeq)
        : texts.slice(state.baselineCount)
      const maxSeq = maxSeqOf(texts)
      if (maxSeq === state.lastMaxSeq) state.stablePolls += 1
      else state.stablePolls = 0
      state.lastMaxSeq = maxSeq
      chats.set(runId, state)
      if (fresh.length === 0) return { runId, status: 'running' }
      if (state.stablePolls < 2) return { runId, status: 'running' }
      if (!loggedHeuristic.has(runId)) {
        loggedHeuristic.add(runId)
        const fields = { mode: 'chat-poll' as const, stablePolls: state.stablePolls }
        if (input.onHeuristic !== undefined) input.onHeuristic(fields)
        // 没接日志口也要留痕：这条判据是降级的，出事时要能从 app.log 看出来用的是哪条。
        else console.warn(JSON.stringify({ marker: 'dsh-terminal-heuristic', ...fields }))
      }
      // 降级判据成立：基线之后的 bot 文本就是这一轮的输出（可能分多条）。
      return {
        runId, status: 'completed',
        output: { text: fresh.map((item) => item.text).join('\n') }
      }
    }
  })
}
