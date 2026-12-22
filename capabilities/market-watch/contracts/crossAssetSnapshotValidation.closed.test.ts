import { describe, expect, it } from 'vitest'

import { metric, reading } from '@capabilities/market-watch/browser'

/**
 * 2026-12-14 的真机事故：契约加了 `closedLegs` 与 `closed` metric，**校验器没跟上**，
 * `exact()` 多键即拒 → 整份快照判成不可用 → 子鼠卡片「行情暂不可用」、BTC/ETH 四条窗口全空。
 *
 * 这一组就是「真快照过校验」那条兜底：判读里带 `closedLegs`、`closedReturns` 里带 closed 的
 * 三态，都必须通过；把它们从白名单拿掉，这里立刻红——也就是今天那张卡片。
 */
describe('三态 closed 与 closedLegs 必须过校验', () => {
  const closedMetric = { state: 'closed', value: 105.5, atMs: '2026-12-11T22:00:00.000Z' }
  const judged = {
    state: 'judged',
    window: '24h',
    scenario: 'risk-on',
    legs: [
      { leg: 'dxy', direction: 'down', returnPercent: -1 },
      { leg: 'gold', direction: 'up', returnPercent: 2 },
      { leg: 'index', direction: 'up', returnPercent: 3 },
      { leg: 'btc', direction: 'up', returnPercent: 4 }
    ],
    refuted: [],
    correlation: { state: 'unavailable', reason: 'missing' },
    relativeReturns: { btcMinusIndex: 0.5, ethMinusBtc: null },
    notices: [],
    closedLegs: [{ leg: 'dxy', atMs: '2026-12-11T22:00:00.000Z' }, { leg: 'gold', atMs: '2026-12-11T21:55:00.000Z' }]
  }

  it('判读带 closedLegs：通过（今天这张卡片就是它被判死）', () => {
    expect(reading(judged, '24h')).toBe(true)
  })

  it('不带 closedLegs 的老形状仍然通过', () => {
    const { closedLegs: _drop, ...withoutClosed } = judged
    expect(reading(withoutClosed, '24h')).toBe(true)
  })

  it('closedLegs 的 atMs 不是规范 UTC / 腿名不在闭集 / 重复一条腿：都拒', () => {
    expect(reading({ ...judged, closedLegs: [{ leg: 'dxy', atMs: '2026-12-11 22:00' }] }, '24h')).toBe(false)
    expect(reading({ ...judged, closedLegs: [{ leg: 'qqq', atMs: '2026-12-11T22:00:00.000Z' }] }, '24h')).toBe(false)
    expect(reading({ ...judged, closedLegs: [{ leg: 'dxy', atMs: '2026-12-11T22:00:00.000Z' }, { leg: 'dxy', atMs: '2026-12-11T22:00:00.000Z' }] }, '24h')).toBe(false)
  })

  it('closed 的 metric：带值与必填 atMs 通过；缺 atMs、值非数、时刻不规范都拒', () => {
    expect(metric(closedMetric)).toBe(true)
    expect(metric({ state: 'closed', value: 105.5 })).toBe(false)
    expect(metric({ state: 'closed', value: Number.NaN, atMs: '2026-12-11T22:00:00.000Z' })).toBe(false)
    expect(metric({ state: 'closed', value: 105.5, atMs: '2026-12-11 22:00' })).toBe(false)
    // available / unavailable 行为不变。
    expect(metric({ state: 'available', value: 1 })).toBe(true)
    expect(metric({ state: 'unavailable', reason: 'missing' })).toBe(true)
  })
})
