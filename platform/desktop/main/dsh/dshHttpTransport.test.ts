import { describe, expect, it, vi } from 'vitest'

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
    expect(post.url).toBe('http://127.0.0.1:5000/api/bot/zodiac-rabbit/messages')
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
      if (url.endsWith('/api/bot/runs/run-9')) return jsonResponse(200, run({ runId: 'run-9', status: 'completed', output: { text: '第二轮' } }))
      return jsonResponse(202, run({ runId: 'run-9', status: 'running' }))
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })
    expect(posted.status).toBe(202)
    await expect(transport.readRun('run-9')).resolves.toMatchObject({ status: 'completed', output: { text: '第二轮' } })
  })

  it('reports an unauthorized handshake as a structured failure instead of throwing', async () => {
    const fetchImpl = (async () => { throw new Error('connect ECONNREFUSED') }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'zodiac-rabbit', text: 'x', idempotencyKey: 'k' })
    expect(posted.snapshot).toMatchObject({ error: { code: 'dsh-unauthorized' } })
    await expect(transport.readRun('run-1')).resolves.toBeUndefined()
  })

  it('rejects a run view it cannot recognise (no runId / unknown status)', () => {
    expect(dshRunSnapshotOf({ status: 'completed' })).toBeUndefined()
    expect(dshRunSnapshotOf({ runId: 'r', status: 'weird' })).toBeUndefined()
    expect(dshRunSnapshotOf({ runId: 'r', status: 'completed', output: { text: 'x' } })).toMatchObject({ runId: 'r' })
  })
})
