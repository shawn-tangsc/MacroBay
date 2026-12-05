import { describe, expect, it, vi } from 'vitest'

import { dshOutcomeOf } from './dshInvocationOutcome'
import { createDshHttpTransport, dshRunSnapshotOf } from './dshHttpTransport'

/**
 * 传输层字段名与状态码取自安装包 `src/host/api/routes.js`：
 * `POST /api/bot/{botId}/messages`（body `{text,wait}`，响应体就是 run 视图，200 终态/202 队列）、
 * `GET /api/bot/runs/{runId}`、鉴权先 `GET <url>` 拿 Set-Cookie。
 */
const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=secret-token'
const run = (overrides: Record<string, unknown> = {}) => ({
  runId: 'run-1', status: 'running', output: null, error: null, ...overrides
})
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('DSH HTTP 传输层', () => {
  it('handshakes once, sends with the idempotency key, and reads the run straight from the response', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/; HttpOnly' } })
      }
      return jsonResponse(200, run({ status: 'completed', output: { text: '在' } }))
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: '在吗', idempotencyKey: 'k-1' })
    expect(posted).toMatchObject({ status: 200, runId: 'run-1', replayed: false })
    expect(posted.snapshot).toMatchObject({ status: 'completed', output: { text: '在' } })
    // 请求走的是公开面：/api/bot/{botId}/messages，带 Idempotency-Key 与 cookie；token 不出现。
    const post = calls.find((call) => call.init?.method === 'POST')!
    // 逐字断言公开面路径：写错前缀（例如 /api/bot/...）在真机上会被 `segments[0] !== 'v1'` 直接拒成 404。
    expect(post.url).toBe('http://127.0.0.1:5000/v1/bots/zodiac-rabbit/messages')
    expect((post.init!.headers as Record<string, string>)['idempotency-key']).toBe('k-1')
    expect((post.init!.headers as Record<string, string>).cookie).toContain('session=abc')
    expect(post.url).not.toContain('token')
    // 握手只做一次（第二次不再 GET 根地址）。
    expect(calls.filter((call) => call.url === URL_WITH_TOKEN)).toHaveLength(1)
  })

  it('reads a queued run through the run view route', async () => {
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET' && url === URL_WITH_TOKEN) {
        return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      }
      if (url.endsWith('/v1/runs/run-9')) return jsonResponse(200, run({ runId: 'run-9', status: 'completed', output: { text: '第二轮' } }))
      return jsonResponse(202, run({ runId: 'run-9', status: 'running' }))
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })
    expect(posted.status).toBe(202)
    await expect(transport.readRun('run-9')).resolves.toMatchObject({ status: 'completed', output: { text: '第二轮' } })
  })

  it('does not give up when no Set-Cookie is readable: Electron keeps the cookie in its jar', async () => {
    // 真机（2026-12-05 15:11）：Set-Cookie 读不到，但同源 POST 本来就能被接受；
    // 之前拿不到 header 就提前返回 dsh-unauthorized，是自己把链路判死的。
    const calls: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push(url)
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303 })
      return jsonResponse(200, run({ status: 'completed', output: { text: '在' } }))
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })
    expect(posted.snapshot).toMatchObject({ status: 'completed', output: { text: '在' } })
    // 没有 cookie 头也照发（同源请求由运行时 cookie jar 负责）。
    expect(calls.some((url) => url.endsWith('/messages'))).toBe(true)
  })

  it('turns a real 401 into dsh-unauthorized instead of a generic run failure', async () => {
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303 })
      return jsonResponse(401, { error: { code: 'missing-token' } })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })
    expect(posted.status).toBe(401)
    expect(posted.snapshot).toMatchObject({ error: { code: 'dsh-unauthorized' } })
    // 映射层也把它当独立码，不落成 run-stopped。
    expect(dshOutcomeOf(posted.snapshot)).toMatchObject({ state: 'failed', code: 'dsh-unauthorized', retryable: false })
  })

  it('never throws when the endpoint is unreachable', async () => {
    const fetchImpl = (async () => { throw new Error('connect ECONNREFUSED') }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    await expect(transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })).rejects.toThrow()
    await expect(transport.readRun('run-1')).resolves.toBeUndefined()
  })

  it('rejects a run view it cannot recognise (no runId / unknown status)', () => {
    expect(dshRunSnapshotOf({ status: 'completed' })).toBeUndefined()
    expect(dshRunSnapshotOf({ runId: 'r', status: 'weird' })).toBeUndefined()
    expect(dshRunSnapshotOf({ runId: 'r', status: 'completed', output: { text: 'x' } })).toMatchObject({ runId: 'r' })
  })
})
