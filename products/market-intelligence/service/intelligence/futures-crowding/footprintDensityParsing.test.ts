import { describe, expect, it } from 'vitest'

import { footprintDensityPolicy } from '../../../contracts/footprintDensity'
import { aggregateFootprintBands, composeFootprintDensity, parseFootprintAsset } from './footprintDensityParsing'

/**
 * 夹具照 2026-12-07 的**真实响应**裁剪：外层 `[tsSeconds, bins]`，内层每档 10 个数
 * （低、高、主动买 base、主动卖 base、买美元、卖美元、买美元、卖美元、买笔数、卖笔数）。
 * 这里只留前四位参与计算，其余保持同样的长度——长度本身就是源的形状。
 */
const HOUR_MS = 60 * 60 * 1_000
const firstHour = [
  1796018400,
  [
    [59915, 59920, 0, 0.055, 0, 3295.5943, 0, 3295.5943, 0, 4],
    [59920, 59925, 14.151, 6.16, 847943.1262, 369120.9611, 847943.1262, 369120.9611, 176, 231],
    [59925, 59930, 13.657, 32.478, 818448.6564, 1946343.3128, 818448.6564, 1946343.3128, 207, 344],
    [59930, 59935, 6.401, 13.876, 383633.9613, 831625.8358, 383633.9613, 831625.8358, 133, 228]
  ]
] as const

/** 168 个小时（7 天）——覆盖判据就是要这个数，所以夹具必须真给满。 */
function envelope(hours: readonly (readonly [number, readonly (readonly number[])[]])[] = []) {
  const base = 1796018400
  const rows = hours.length > 0
    ? hours
    : Array.from({ length: 168 }, (_, index) => [base + index * 3600, firstHour[1]] as const)
  return { code: 200, msg: 'success', data: rows }
}

const asOf = '2026-12-07T05:00:00.000Z'

describe('足迹图解析与聚合', () => {
  it('把源的 5 美元细档按固定档宽归到一档，并只取 base 币的量', () => {
    // BTC 档宽 300：59915 落进 [59700, 60000) 那档。
    const bands = aggregateFootprintBands(firstHour[1], 'btc')!
    expect(bands).toHaveLength(1)
    const band = bands[0]!
    expect(band.lowPrice).toBe(59_700)
    expect(band.highPrice).toBe(60_000)
    // 主动买 = 四档之和（base 币），不取美元那两列。
    expect(band.buyVolume).toBeCloseTo(0 + 14.151 + 13.657 + 6.401, 6)
    expect(band.sellVolume).toBeCloseTo(0.055 + 6.16 + 32.478 + 13.876, 6)
    expect(band.buyVolume).toBeLessThan(100)
  })

  it('档宽是源细档宽的整数倍才允许聚合，切裂就判读不到', () => {
    // ETH 档宽 20（5 的倍数）成立；BTC 300 也成立。换成不是 5 的倍数的宽度，一档会切裂一笔成交。
    expect(aggregateFootprintBands(firstHour[1], 'eth')).toBeDefined()
    expect(footprintDensityPolicy.bandWidth.btc % 5).toBe(0)
    expect(footprintDensityPolicy.bandWidth.eth % 5).toBe(0)
  })

  it('168 个小时才算近 7 天；少一小时就判读不到', () => {
    const btcOk = parseFootprintAsset(envelope(), 'btc')
    const full = composeFootprintDensity({ asOf, btc: btcOk, eth: parseFootprintAsset(envelope(), 'eth') })
    expect(full.state).toBe('available')
    if (full.state !== 'available') return
    expect(full.bars).toBe(168)
    expect(full.windowMs).toBe(7 * 24 * HOUR_MS)
    expect(full.barMs).toBe(HOUR_MS)

    const shortBtc = parseFootprintAsset(envelope(
      Array.from({ length: 167 }, (_, index) => [1796018400 + index * 3600, firstHour[1]] as const)
    ), 'btc')
    const short = composeFootprintDensity({ asOf, btc: shortBtc, eth: parseFootprintAsset(envelope(), 'eth') })
    // 167 × 1h < 7 天：行头写 7 天而图上只有 6 天 23 小时，就是静默缩水。
    expect(short.state).toBe('unavailable')
  })

  it('档数超上限是结构拒绝，不合并相邻档来凑', () => {
    // 价格跨度 121 档 × 300 = 36,300 美元，超过「最多 120 档」。
    const wide = Array.from({ length: 121 }, (_, index) => {
      const low = 40_000 + index * 300
      return [low, low + 5, 1, 1, 1, 1, 1, 1, 1, 1] as const
    })
    const payload = envelope(Array.from({ length: 168 }, (_, index) => [1796018400 + index * 3600, wide] as const))
    expect(parseFootprintAsset(payload, 'btc').state).toBe('unavailable')
  })

  it('坏形状一律读不到：倒序时间、缺档、非数字', () => {
    const reversed = envelope([
      [1796018400 + 3600, firstHour[1]] as const,
      [1796018400, firstHour[1]] as const,
      ...Array.from({ length: 166 }, (_, index) => [1796018400 + (index + 2) * 3600, firstHour[1]] as const)
    ])
    expect(parseFootprintAsset(reversed, 'btc').state).toBe('unavailable')
    expect(parseFootprintAsset({ code: 200, data: [] }, 'btc').state).toBe('unavailable')
    expect(parseFootprintAsset({ code: 500 }, 'btc').state).toBe('unavailable')
    expect(parseFootprintAsset(null, 'btc').state).toBe('unavailable')
    const badBin = envelope(Array.from({ length: 168 }, (_, index) => [1796018400 + index * 3600, [[59_915, 59_920, 'x'] as unknown as readonly number[]]] as const))
    expect(parseFootprintAsset(badBin, 'btc').state).toBe('unavailable')
  })

  it('没有成交的档不收；两边都是 0 的细档不造出带', () => {
    const zeroOnly = [[60_000, 60_005, 0, 0, 0, 0, 0, 0, 0, 0] as const]
    const payload = envelope(Array.from({ length: 168 }, (_, index) => [1796018400 + index * 3600, zeroOnly] as const))
    const emptyBtc = parseFootprintAsset(payload, 'btc')
    expect(emptyBtc.state).toBe('ok')
    const result = composeFootprintDensity({ asOf, btc: emptyBtc, eth: emptyBtc })
    // 两路都没有成交 = 确实没有（empty），不是读不到（unavailable）。
    expect(result.state).toBe('empty')
  })
})
