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

type ChatState = { baselineCount: number; stablePolls: number; lastCount: number }

export function createDshHttpTransport(input: Readonly<{
  /** `bypassEmbedProcess.state()` 给的 url（带 token）；只在内存里传，不落盘不打印。 */
  url: string
  fetchImpl: typeof fetch
  /** 降级判据的日志出口（每次 invoke 只打一行）。 */
  onHeuristic?: (fields: Readonly<{ mode: 'chat-poll'; stablePolls: number }>) => void
}>): DshInvocationTransport {
  const origin = new URL(input.url).origin
  let cookie: string | undefined
  const chats = new Map<string, ChatState>()
  const loggedHeuristic = new Set<string>()

  const ensureCookie = async (): Promise<void> => {
    if (cookie !== undefined) return
    try {
      const response = await input.fetchImpl(input.url, { method: 'GET' })
      const raw = response.headers.get('set-cookie') ?? ''
      const pair = raw.split(';')[0]?.trim() ?? ''
      if (pair.includes('=')) cookie = pair
    } catch {
      // 拿不到 Set-Cookie 不等于没凭据：Electron 的 net.fetch 自带 cookie jar（真机 2026-12-05 的教训）。
    }
  }

  const post = async (endpoint: string, payload: Record<string, unknown>): Promise<Readonly<{ ok: boolean; value: unknown; code?: string }>> => {
    await ensureCookie()
    const response = await input.fetchImpl(`${origin}/api/bot`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie === undefined ? {} : { cookie })
      },
      body: JSON.stringify({ endpoint, payload })
    })
    if (response.status === 405) return { ok: false, value: undefined, code: 'http-405' }
    if (response.status === 401 || response.status === 403) return { ok: false, value: undefined, code: 'dsh-unauthorized' }
    if (response.status === 404) return { ok: false, value: undefined, code: 'dsh-route-not-found' }
    const body = await response.json().catch(() => undefined)
    const envelope = envelopeOf(body)
    return envelope.ok ? { ok: true, value: envelope.value } : { ok: false, value: undefined, code: envelope.code }
  }

  const readChat = async (botId: string): Promise<unknown> => {
    const page = await post('chat', { botId })
    return page.ok ? page.value : undefined
  }

  return Object.freeze({
    async postMessage({ botId, text, idempotencyKey }) {
      // 发送前先记基线：这一轮新出现的 bot 文本才属于这次调用。
      const page = await readChat(botId)
      const baselineCount = botTextsOf(page).length
      chats.set(botId, { baselineCount, stablePolls: 0, lastCount: baselineCount })
      const sent = await post('send', { sessionId: botId, text, requestId: idempotencyKey })
      if (!sent.ok) {
        return {
          status: 0, runId: botId, replayed: false,
          snapshot: { runId: botId, status: 'failed', error: { code: sent.code ?? 'dsh-send-failed' } }
        }
      }
      return { status: 202, runId: botId, replayed: false, snapshot: { runId: botId, status: 'running' } }
    },

    async readRun(runId) {
      const page = await readChat(runId)
      const texts = botTextsOf(page)
      const state = chats.get(runId) ?? { baselineCount: 0, stablePolls: 0, lastCount: 0 }
      const fresh = texts.filter((item) => item.seq > 0 ? true : true).slice(state.baselineCount)
      if (texts.length === state.lastCount) state.stablePolls += 1
      else state.stablePolls = 0
      state.lastCount = texts.length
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
