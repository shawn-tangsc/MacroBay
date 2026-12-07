import { describe, expect, it, vi } from 'vitest'

import { createFuturesCrowdingRequestCache } from './futuresCrowdingRequestCache'

/**
 * 请求预算（2026-12-07）：一轮最多 6 次，源限频 10 次/60 秒；切资产会重读，切两次就 8 次。
 * 这一层把「同一资产同一个小时桶、60 秒内」的重复读合并成一次，在途也合并。
 */
describe('合约拥挤度的请求合并', () => {
  it('60 秒内同一个键只发一次，在途也合并', async () => {
    let now = 1_000
    const cache = createFuturesCrowdingRequestCache({ now: () => now })
    const load = vi.fn(async () => 1)
    expect(await cache.read('ratio:btc:1', load)).toBe(1)
    expect(await cache.read('ratio:btc:1', load)).toBe(1)
    expect(load).toHaveBeenCalledTimes(1)
    // 不同资产各算各的。
    await cache.read('ratio:eth:1', load)
    expect(load).toHaveBeenCalledTimes(2)
    // 过了窗口再读一次：一小时一根的数据在 60 秒内不会变，但过了窗口该重新问。
    now += 60_001
    await cache.read('ratio:btc:1', load)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('失败不留在缓存里：重试真的会重发', async () => {
    const cache = createFuturesCrowdingRequestCache({ now: () => 0 })
    const failing = vi.fn(async () => { throw new Error('429') })
    await expect(cache.read('k', failing)).rejects.toThrow('429')
    await cache.read('k', failing).catch(() => undefined)
    expect(failing).toHaveBeenCalledTimes(2)
  })
})
