import { describe, expect, it, vi } from 'vitest'

import { createDshEnsureRunning } from './dshEnsureRunning'
import { createDshHttpTransport } from './dshHttpTransport'

/**
 * 按需拉起 DSH（用户 2026-12-05 00:5x）：不该要求每次启动应用都点开「AI（直连）」。
 * 幂等由 `process.start()` 保证；这里每次使用前都问一次，且不缓存 url（进程重启后端口会变）。
 */
const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=secret-token'

describe('按需拉起 DSH', () => {
  /**
   * 冷启动窗口（用户 2026-12-08 05:2x：消息没送进去、Harness 里看不到对话）。
   *
   * 真机时序：`21:26:27.8` 触发启动 → `21:26:28.4` status=starting → `21:26:30.0` status=ready。
   * 第一条真实消息就落在这 2.2 秒里。旧实现把 `starting` 当「拿不到地址」立刻交回上层，
   * 上层于是带着一个**还没就绪**的进程去发消息——现在必须**等**，等到 ready 再给地址。
   */
  it('waits out the cold-start window instead of handing back a process that is still starting', async () => {
    let clock = 0
    const start = vi.fn()
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValueOnce({ status: 'ready', url: URL_WITH_TOKEN })
    const onUnavailable = vi.fn()
    const ensure = createDshEnsureRunning({
      start, onUnavailable, readyTimeoutMs: 20_000, pollMs: 250,
      now: () => clock, sleep: async (ms) => { clock += ms }
    })

    await expect(ensure()).resolves.toEqual({ state: 'ready', url: URL_WITH_TOKEN })
    expect(start).toHaveBeenCalledTimes(3)
    // 还在起**不是**故障：不许走系统级那条（那会发一条「DSH 不可用」的通知，而它 2 秒后就好了）。
    expect(onUnavailable).not.toHaveBeenCalled()
  })

  it('reports not-ready by name when the budget runs out, never as a started process', async () => {
    let clock = 0
    const onUnavailable = vi.fn()
    const ensure = createDshEnsureRunning({
      start: async () => ({ status: 'starting' }), onUnavailable,
      readyTimeoutMs: 1_000, pollMs: 250, now: () => clock, sleep: async (ms) => { clock += ms }
    })

    const outcome = await ensure()

    expect(outcome).toMatchObject({ state: 'not-ready' })
    expect(onUnavailable).toHaveBeenCalledWith('not-ready')
    // 到点即停，不许无限等：预算 1s，±一轮轮询。
    expect(clock).toBeLessThanOrEqual(1_500)
  })

  it('reports a failed start by name and never throws', async () => {
    const thrown = createDshEnsureRunning({ start: async () => { throw new Error('spawn-failed') } })
    await expect(thrown()).resolves.toEqual({ state: 'unavailable', reason: 'spawn-failed' })
    const failed = createDshEnsureRunning({ start: async () => ({ status: 'failed', reason: 'bundle-missing' }) })
    await expect(failed()).resolves.toEqual({ state: 'unavailable', reason: 'bundle-missing' })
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
    // 端到端形态：transport 的地址解析就是 ensureRunning——不 attach 页面也能发出去。
    const ensure = createDshEnsureRunning({ start: async () => ({ status: 'ready', url: URL_WITH_TOKEN }) })
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return new Response(JSON.stringify({
        ok: true,
        value: body.endpoint === 'chat' ? { items: [] } : { queued: true }
      }), { status: 200 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ resolveEndpoint: ensure, fetchImpl })
    expect(await transport.postMessage({ botId: 'session-abc', text: 'x', idempotencyKey: 'k' }))
      .toMatchObject({ snapshot: { status: 'running' } })
  })
})
