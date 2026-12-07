import { describe, expect, it, vi } from 'vitest'

import { createBinanceLongShortRatioRead } from './binanceLongShortRatio'

/**
 * 币安直连多空比（2026-12-07 用户定：默认币安，0xRouter 只在它失败时兜底）。
 *
 * 夹具是当天真机抓的真实响应形状（`fapi.binance.com/futures/data/...`，单位比值是字符串、
 * `timestamp` 毫秒）。对齐实测：币安 21:00Z 的 2.1516 = 0xRouter 20:00Z 的 2.1516，
 * 两边逐位相同，只有时间戳标签差一小时。
 */
const asOf = '2026-12-07T21:30:00.000Z'

const rows = (symbol: string, values: readonly (readonly [string, number])[]) =>
  values.map(([timestamp, ratio]) => ({
    symbol, longAccount: '0.68', shortAccount: '0.32',
    longShortRatio: String(ratio), timestamp: Date.parse(timestamp)
  }))

const payloadOf = (asset: 'btc' | 'eth') => ({
  topPositions: rows(asset === 'btc' ? 'BTCUSDT' : 'ETHUSDT', [['2026-12-07T20:00:00Z', 1.5166], ['2026-12-07T21:00:00Z', 1.5192]]),
  topAccounts: rows(asset === 'btc' ? 'BTCUSDT' : 'ETHUSDT', [['2026-12-07T20:00:00Z', 2.4758], ['2026-12-07T21:00:00Z', 2.4674]]),
  allAccounts: rows(asset === 'btc' ? 'BTCUSDT' : 'ETHUSDT', [['2026-12-07T20:00:00Z', 2.1586], ['2026-12-07T21:00:00Z', 2.1516]])
})

function build(mode: 'ok' | 'http-429' | 'garbage' = 'ok') {
  const urls: string[] = []
  const request = vi.fn(async ({ url }: { url: string }) => {
    urls.push(url)
    if (mode === 'http-429') return { ok: false as const, reason: 'http-429' }
    const asset = url.includes('ETHUSDT') ? 'eth' : 'btc'
    const path = url.includes('topLongShortPositionRatio') ? 'topPositions'
      : url.includes('topLongShortAccountRatio') ? 'topAccounts' : 'allAccounts'
    return { ok: true as const, body: JSON.stringify(mode === 'garbage' ? { unexpected: true } : payloadOf(asset)[path]) }
  })
  return { read: createBinanceLongShortRatioRead({ request }), urls, request }
}

describe('币安直连多空比', () => {
  it('三条序列解析成与契约相同的形状，数值与真机响应一致', async () => {
    const { read, urls } = build()
    const result = await read.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.asOf).toBe(asOf)
    expect(result.barMs).toBe(3_600_000)
    expect(result.points.allAccounts.at(-1)!.ratio).toBeCloseTo(2.1516, 6)
    expect(result.points.topAccounts.at(-1)!.ratio).toBeCloseTo(2.4674, 6)
    expect(result.points.topPositions.at(-1)!.ratio).toBeCloseTo(1.5192, 6)
    expect(result.points.topPositions.at(-1)!.observedAt).toBe('2026-12-07T21:00:00.000Z')
    // 三条端点各一次，带 symbol/period/limit，不要密钥。
    expect(urls).toHaveLength(3)
    for (const url of urls) {
      expect(url).toContain('symbol=BTCUSDT')
      expect(url).toContain('period=1h')
      expect(url).toContain('limit=168')
      expect(url.startsWith('https://fapi.binance.com/futures/data/')).toBe(true)
    }
  })

  it('ETH 换交易对，不换端点', async () => {
    const { read, urls } = build()
    const result = await read.ratios({ asOf, asset: 'eth' })
    expect(result.state).toBe('available')
    expect(urls.every((url) => url.includes('symbol=ETHUSDT'))).toBe(true)
  })

  it('任一条失败就整份读不到（不拿另一条顶）', async () => {
    const { read } = build('http-429')
    await expect(read.ratios({ asOf, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
  })

  it('响应形状不对也判读不到', async () => {
    const { read } = build('garbage')
    await expect(read.ratios({ asOf, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
  })
})
