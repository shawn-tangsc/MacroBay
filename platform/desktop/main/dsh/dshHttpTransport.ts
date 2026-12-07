/**
 * Owner: platform/desktop/main/dsh。
 *
 * 端口的 host 桥传输层：DSH 嵌在窗口里那一套 **host ���接口**，不是 `/v1` 那套独立 HTTP 通道。
 *
 * 依据（安装包 `src/host/channel.js`）：宿主桥是 `POST /api/bot { endpoint, payload }`，
 * 端点是 `send`（`{ sessionId, text, requestId }`）与 `chat`（`{ botId, cursor, steps }`）。
 * 真机 2026-12-05：`/v1/bots/{id}/messages` 打到 host 端口回 **405**——那是另一套要单独起的服务，
 * 不是这条路。
 *
 * ## 终态判据：**降级判据，已明确标注**
 *
 * `/v1` 那套有 run 视图（`status`）与 run SSE；host 桥的 `chat` **没有**任何「这一轮跑完没有」的字段
 * （items 只有 `{ kind:'text', text, time, step, seq, turn }`）。所以这里用的是**降级判据**：
 *
 * 1. 发送前记下 `chat` 的基线（已有条目数）；
 * 2. 轮询 `chat`，直到**基线之后出现了 bot 文本**；
 * 3. 且**连续两次轮询没有新增条目** → 认为这一轮结束，取基线之后的全部 bot 文本；
 * 4. 硬超时由端口给（watchdog 与业务超时都在端口那一侧）。
 *
 * 这条判据的代价写清楚：模型若在同一次回复里停超过一个轮询间隔再继续输出，会被提前判完成。
 * 因此每次走这条降级路径都打一行 `dsh-terminal-heuristic` 日志（调用方据此知道「这次不是结构信号」）。
 * 一旦确认 `/v1` 那套（run 视图 + SSE）能在本机起来，应换回结构判据——端口接口不用改。
 */
import type { DshInvocationTransport } from './dshInvocationPort'
import type { DshRunSnapshot, DshRunStatus } from './dshInvocationOutcome'

const STATUSES: readonly DshRunStatus[] = ['queued', 'running', 'completed', 'stopped', 'failed']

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

export function createDshHttpTransport(input: Readonly<{
  /** 固定 url（旧形态，测试用）。真正接线用下面的 `resolveUrl`。 */
  url?: string
  /**
   * **按需拿地址**：每次真要用 DSH 之前调它（调用方内部应接 `bypassEmbedProcess.start()`，
   * 那是幂等的：ready 直接返回、起中返回同一个 promise）。返回 undefined 就是「起不来」，
   * 端口按 `dsh-unavailable` 处理，**不静默退回旧链路**。
   *
   * 用户 2026-12-05：不该要求他每次启动应用都手动点开「AI（直连）」才让 DSH 起来。
   */
  resolveUrl?: () => Promise<string | undefined> | string | undefined
  fetchImpl: typeof fetch
  /** 降级判据的日志出口（每次 invoke 只打一行）。 */
  onHeuristic?: (fields: Readonly<{ mode: 'chat-poll'; stablePolls: number }>) => void
}>): DshInvocationTransport {
  let cookie: string | undefined
  let explicitCookieFor: string | undefined
  /** 每次用之前拿地址：有 resolveUrl 就先问它（懒启动入口），否则用固定 url。 */
  const endpointOf = async (): Promise<string | undefined> => {
    const resolved = input.resolveUrl === undefined ? input.url : await Promise.resolve(input.resolveUrl()).catch(() => undefined)
    if (resolved === undefined || resolved === '') return undefined
    return resolved
  }
  const unavailable = (runId: string) => ({ status: 0, runId, replayed: false, snapshot: { runId, status: 'stopped' as const, error: { code: 'dsh-unavailable' } } })
  const chats = new Map<string, ChatState>()
  const loggedHeuristic = new Set<string>()

  const ensureCookie = async (url: string): Promise<void> => {
    if (cookie !== undefined && explicitCookieFor === new URL(url).origin) return
    try {
      const response = await input.fetchImpl(url, { method: 'GET' })
      const raw = response.headers.get('set-cookie') ?? ''
      const pair = raw.split(';')[0]?.trim() ?? ''
      if (pair.includes('=')) {
        cookie = pair
        explicitCookieFor = new URL(url).origin
      }
    } catch {
      // 拿不到 Set-Cookie 不等于没凭据：Electron 的 net.fetch 自带 cookie jar（真机 2026-12-05 的教训）。
    }
  }

  const post = async (
    endpoint: string,
    payload: Record<string, unknown>,
    options: Readonly<{ signal?: AbortSignal; timeoutMs?: number }> = {}
  ): Promise<Readonly<{ ok: boolean; value: unknown; code?: string; message?: string }>> => {
    const url = await endpointOf()
    if (url === undefined) return { ok: false, value: undefined, code: 'dsh-unavailable' }
    await ensureCookie(url)
    const origin = new URL(url).origin
    const timeout = options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs)
    const signal = options.signal === undefined
      ? timeout
      : timeout === undefined ? options.signal : AbortSignal.any([options.signal, timeout])
    const response = await input.fetchImpl(`${origin}/api/bot`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie === undefined ? {} : { cookie })
      },
      body: JSON.stringify({ endpoint, payload }),
      ...(signal === undefined ? {} : { signal })
    })
    if (response.status === 405) return { ok: false, value: undefined, code: 'http-405' }
    if (response.status === 401 || response.status === 403) return { ok: false, value: undefined, code: 'dsh-unauthorized' }
    if (response.status === 404) return { ok: false, value: undefined, code: 'dsh-route-not-found' }
    const body = await response.json().catch(() => undefined)
    const envelope = envelopeOf(body)
    return envelope.ok
      ? { ok: true, value: envelope.value }
      : { ok: false, value: undefined, code: envelope.code, ...(envelope.message === undefined ? {} : { message: envelope.message }) }
  }

  const readChat = async (botId: string): Promise<unknown> => {
    const page = await post('chat', { botId })
    return page.ok ? page.value : undefined
  }

  return Object.freeze({
    async postMessage({ botId, sessionId, text, idempotencyKey }) {
      // 发送前先确认 DSH 在跑：拿不到地址就具名失败（不落到后续 chat/send 去撞空）。
      if (await endpointOf() === undefined) return unavailable(botId)
      // 发送前先记基线：这一轮新出现的 bot 文本才属于这次调用。
      const page = await readChat(botId)
      const baselineCount = botTextsOf(page).length
      const baselineSeq = maxSeqOf(botTextsOf(page))
      chats.set(botId, { baselineCount, baselineSeq, stablePolls: 0, lastMaxSeq: baselineSeq })
      // `sessionId` 是 startFreshPart 之后的那条新 part；缺省仍发到 bot 的当前前台 part。
      const sent = await post('send', { sessionId: sessionId ?? botId, text, requestId: idempotencyKey })
      if (!sent.ok) {
        return {
          status: 0, runId: botId, replayed: false,
          snapshot: { runId: botId, status: 'failed', error: { code: sent.code ?? 'dsh-send-failed' } }
        }
      }
      return { status: 202, runId: botId, replayed: false, snapshot: { runId: botId, status: 'running' } }
    },

    async startFreshPart({ botId, signal }) {
      if (await endpointOf() === undefined) return { ok: false, code: 'dsh-unavailable' }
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
          code: sent.code ?? 'dsh-new-part-failed',
          ...(sent.message === undefined ? {} : { message: sent.message })
        }
      }
      const sessionId = (sent.value as { sessionId?: unknown } | undefined)?.sessionId
      if (typeof sessionId !== 'string' || sessionId === '') return { ok: false, code: 'dsh-new-part-invalid' }
      return { ok: true, sessionId }
    },

    async readRun(runId) {
      if (await endpointOf() === undefined) return { runId, status: 'stopped', error: { code: 'dsh-unavailable' } }
      const page = await readChat(runId)
      const texts = botTextsOf(page)
      const state = chats.get(runId) ?? { baselineCount: 0, baselineSeq: 0, stablePolls: 0, lastMaxSeq: 0 }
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
