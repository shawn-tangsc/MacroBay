import { describe, expect, it } from 'vitest'

import { parseLongShortRatio, parseLongShortSeries } from './longShortRatioParsing'

/** 夹具照 2026-12-07 的真实响应：`time` 毫秒、比值是**字符串**、一次 500 条。 */
const hour = 3_600_000
const asOf = '2026-12-07T05:00:00.000Z'
const asOfMs = Date.parse(asOf)

function series(count: number, base = 1.2) {
  return {
    code: 200,
    msg: 'success',
    data: Array.from({ length: count }, (_, index) => ({
      time: asOfMs - (count - 1 - index) * hour,
      open: '1.1', high: '1.3', low: '1.0',
      close: String(Number((base + index / 1000).toFixed(4)))
    }))
  }
}

const payloads = (count = 170) => ({
  topPositions: series(count),
  topAccounts: series(count, 0.95),
  allAccounts: series(count, 1.03)
})

describe('多空比解析', () => {
  it('取 close 当比值、毫秒转 canonical 时刻', () => {
    const points = parseLongShortSeries(series(2))!
    expect(points).toHaveLength(2)
    expect(points[1]!.observedAt).toBe(new Date(asOfMs).toISOString())
    expect(typeof points[1]!.ratio).toBe('number')
    expect(points[1]!.ratio).toBeGreaterThan(0)
  })

  it('三条都在、覆盖满 7 天才给 available', () => {
    const result = parseLongShortRatio({ payloads: payloads(170), asset: 'btc', asOf })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(Object.keys(result.points).sort()).toEqual(['allAccounts', 'topAccounts', 'topPositions'])
    // 裁到窗口内：170 条里最老的那几条落在 7 天以前，要被裁掉。
    const count = result.points.topPositions.length
    expect(count).toBeLessThanOrEqual(169)
    expect(count).toBeGreaterThan(165)
  })

  it('任一条读不到就整条读不到，不拿另两条顶', () => {
    const broken = { ...payloads(170), topAccounts: { code: 500 } }
    expect(parseLongShortRatio({ payloads: broken, asset: 'btc', asOf }).state).toBe('unavailable')
    const badRow = { code: 200, data: [{ time: asOfMs, close: 'x' }] }
    expect(parseLongShortRatio({ payloads: { ...payloads(170), allAccounts: badRow }, asset: 'btc', asOf }).state).toBe('unavailable')
  })

  it('覆盖不满 7 天算读不到：图上写「近 7 天」就得真有 7 天', () => {
    expect(parseLongShortRatio({ payloads: payloads(24), asset: 'btc', asOf }).state).toBe('unavailable')
  })

  it('三条都确实没有点是 empty，不是读不到', () => {
    const empty = { code: 200, data: [] }
    const result = parseLongShortRatio({ payloads: { topPositions: empty, topAccounts: empty, allAccounts: empty }, asset: 'btc', asOf })
    expect(result.state).toBe('empty')
  })

  it('连续缺口超过窗口 1/5（约 33.6 小时）判读不到', () => {
    const full = series(169)
    // 挖掉连续 40 小时：首末仍盖满 7 天，但那条线会是首末两点连出来的假线。
    const holeStart = Date.parse(asOf) - 100 * hour
    const holed = { ...full, data: full.data.filter((row) => row.time < holeStart || row.time > holeStart + 40 * hour) }
    const result = parseLongShortRatio({ payloads: { topPositions: holed, topAccounts: holed, allAccounts: holed }, asset: 'btc', asOf })
    expect(result.state).toBe('unavailable')
  })

  it('缺口留在中间不影响覆盖（首末盖满即可）', () => {
    const full = series(169)
    const holed = { ...full, data: full.data.filter((_, index) => index % 10 !== 0) }
    const result = parseLongShortRatio({
      payloads: { topPositions: holed, topAccounts: holed, allAccounts: holed },
      asset: 'btc',
      asOf
    })
    expect(result.state).toBe('available')
  })
})
