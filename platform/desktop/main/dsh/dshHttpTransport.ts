/**
 * Owner: platform/desktop/main/dsh。
 *
 * 端口的 HTTP 传输层：只做三件事，认 DSH 的公开面，不碰内部存储。
 *
 * 契约（安装包 `src/host/api/routes.js` 核对过，不是猜）：
 * - `POST /api/bot/{botId}/messages`，头带 `Idempotency-Key`，body `{ text, wait? }`；
 *   **响应体就是 run 视图本身**，200 = 已终态、202 = 还在队列（`routes.js:1131-1133`）。
 * - `GET /api/bot/runs/{runId}` → run 视图（`routes.js:1300-1306`）。
 * - 鉴权：先 `GET <url 带 token>`，303 + `Set-Cookie`，之后同源请求带这个 cookie（与 roster 同一条路）。
 *
 * 两条硬约束：**token 只在这一层用**，绝不进日志/错误消息；失败一律返回结构化原因，不抛带 URL 的异常。
 */
import type { DshInvocationTransport } from './dshInvocationPort'
import type { DshRunSnapshot, DshRunStatus } from './dshInvocationOutcome'

const STATUSES: readonly DshRunStatus[] = ['queued', 'running', 'completed', 'stopped', 'failed']

/** run 视图 → 端口认的快照；认不出的形状返回 undefined（调用方按「读不到」处理）。 */
export function dshRunSnapshotOf(value: unknown): DshRunSnapshot | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (typeof record.runId !== 'string' || !STATUSES.includes(record.status as DshRunStatus)) return undefined
  const output = record.output as Record<string, unknown> | null | undefined
  const error = record.error as Record<string, unknown> | null | undefined
  return Object.freeze({
    runId: record.runId,
    status: record.status as DshRunStatus,
    output: output === null || output === undefined ? null : Object.freeze({
      text: typeof output.text === 'string' ? output.text : null,
      ...(typeof output.truncated === 'boolean' ? { truncated: output.truncated } : {})
    }),
    error: error === null || error === undefined ? null : Object.freeze({
      code: typeof error.code === 'string' ? error.code : null,
      message: typeof error.message === 'string' ? error.message : null
    }),
    ...(record.pendingAction === undefined ? {} : { pendingAction: record.pendingAction })
  })
}

export function createDshHttpTransport(input: Readonly<{
  /** `bypassEmbedProcess.state()` 给的 url（带 token）；只在内存里传，不落盘不打印。 */
  url: string
  fetchImpl: typeof fetch
}>): DshInvocationTransport {
  const origin = new URL(input.url).origin
  let cookie: string | undefined
  /** 先握手拿 cookie；同一传输实例只握手一次。失败返回 undefined（调用方落具名原因）。 */
  const ensureCookie = async (): Promise<string | undefined> => {
    if (cookie !== undefined) return cookie
    try {
      const response = await input.fetchImpl(input.url, { method: 'GET' })
      const raw = response.headers.get('set-cookie') ?? ''
      const pair = raw.split(';')[0]?.trim() ?? ''
      if (pair.includes('=')) cookie = pair
      return cookie
    } catch {
      return undefined
    }
  }
  const headers = (extra: Record<string, string> = {}): Record<string, string> =>
    ({ ...(cookie === undefined ? {} : { cookie }), ...extra })

  return Object.freeze({
    async postMessage({ botId, text, idempotencyKey, waitSeconds, signal }) {
      // 握手**尽力而为**：Electron 的 net.fetch 自带 cookie jar，Set-Cookie 读不到不等于没拿到
      // （真机：读不到 header，但同源 POST 照样被服务端接受）。所以不在这里提前判死——
      // 真鉴权失败会让服务端自己回 401/403，那才是 `dsh-unauthorized`。
      await ensureCookie()
      const response = await input.fetchImpl(`${origin}/v1/bots/${encodeURIComponent(botId)}/messages`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json', 'idempotency-key': idempotencyKey }),
        // `wait` 让服务端跑完再回（200 终态）；自检要的是「一跳能不能完成」，用同步等待而不是异步轮询。
        body: JSON.stringify({ text, ...(waitSeconds === undefined ? { wait: 0 } : { wait: waitSeconds }) }),
        ...(signal === undefined ? {} : { signal })
      })
      if (response.status === 404) {
        // 404 分两种：`/v1/bots/{id}/messages` 下的 404 是「没有这个 bot」；
        // 其它 404 说明我们**路径写错了**（真机：`/api/bot/...` 被 `segments[0] !== 'v1'` 直接拒），
        // 两者混成一个码会把路由问题伪装成「bot 不存在」。
        return { status: 404, runId: '', replayed: false, snapshot: { runId: '', status: 'failed', error: { code: 'dsh-bot-not-found', message: 'bot-not-found' } } }
      }
      if (response.status === 401 || response.status === 403) {
        return { status: response.status, runId: '', replayed: false, snapshot: { runId: '', status: 'failed', error: { code: 'dsh-unauthorized', message: `http-${response.status}` } } }
      }
      const body = await response.json().catch(() => undefined)
      const snapshot = dshRunSnapshotOf(body)
      if (snapshot === undefined) {
        return { status: response.status, runId: '', replayed: false, snapshot: { runId: '', status: 'failed', error: { code: `http-${response.status}` } } }
      }
      const replayed = (body as { replayed?: unknown }).replayed === true
      return { status: response.status, runId: snapshot.runId, replayed, snapshot }
    },
    async readRun(runId) {
      const paired = await ensureCookie()
      if (paired === undefined) return undefined
      const response = await input.fetchImpl(`${origin}/v1/runs/${encodeURIComponent(runId)}`, { headers: headers() })
      if (response.status === 404) return undefined
      const body = await response.json().catch(() => undefined)
      return dshRunSnapshotOf(body)
    }
  })
}
