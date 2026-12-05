import { describe, expect, it, vi } from 'vitest'

import { createDshEnsureRunning } from './dshEnsureRunning'
import { createDshHttpTransport } from './dshHttpTransport'

/**
 * 按需拉起 DSH（用户 2026-12-05 00:5x）：不该要求每次启动应用都点开「AI（直连）」。
 * 幂等由 `process.start()` 保证；这里每次使用前都问一次，且不缓存 url（进程重启后端口会变）。
 */
const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=secret-token'

describe('按需拉起 DSH', () => {
  it('拉起来之后给出带 token 的地址；起不来就给 undefined（端口落 dsh-unavailable）', async () => {
    const start = vi.fn()
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValueOnce({ status: 'ready', url: URL_WITH_TOKEN })
    const onUnavailable = vi.fn()
    const ensure = createDshEnsureRunning({ start, onUnavailable })
    // 第一次还在起：没有地址，记具名原因。
    expect(await ensure()).toBeUndefined()
    expect(onUnavailable).toHaveBeenCalledWith('starting')
    // 第二次 ready：给地址。
    expect(await ensure()).toBe(URL_WITH_TOKEN)
  })

  it('reports a failed start by name and never throws', async () => {
    const ensure = createDshEnsureRunning({ start: async () => { throw new Error('spawn-failed') } })
    await expect(ensure()).resolves.toBeUndefined()
    const failed = createDshEnsureRunning({ start: async () => ({ status: 'failed', reason: 'bundle-missing' }) })
    await expect(failed()).resolves.toBeUndefined()
  })

  it('never caches the address: a ready process is asked again each use', async () => {
    // 不缓存是故意的：进程崩溃重启后端口会变，缓存旧 url 会把后续每一次都打空。
    const start = vi.fn(async () => ({ status: 'ready' as const, url: URL_WITH_TOKEN }))
    const ensure = createDshEnsureRunning({ start })
    await ensure()
    await ensure()
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('lets the transport run without anyone opening the AI screen', async () => {
    // 端到端形态：transport 的 resolveUrl 就是 ensureRunning——不 attach 页面也能发出去。
    const ensure = createDshEnsureRunning({ start: async () => ({ status: 'ready', url: URL_WITH_TOKEN }) })
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return new Response(JSON.stringify({
        ok: true,
        value: body.endpoint === 'chat' ? { items: [] } : { queued: true }
      }), { status: 200 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ resolveUrl: ensure, fetchImpl })
    expect(await transport.postMessage({ botId: 'session-abc', text: 'x', idempotencyKey: 'k' }))
      .toMatchObject({ snapshot: { status: 'running' } })
  })
})
