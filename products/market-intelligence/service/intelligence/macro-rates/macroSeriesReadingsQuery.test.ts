import { describe, expect, it } from 'vitest'

import { createMacroSeriesReadingsQuery } from './macroSeriesReadingsQuery'
import { createMacroMarketStore } from '../macro-market/macroMarketStore'

/**
 * 只读查询口（用户 2026-12-12）：未羊与寅虎按序列取最近 N 条读数，不各自读库。
 *
 * 判据是四条边界各一条：认识的序列给读数（新的在前）、认识但没有行是空态、库读失败是错误态、
 * 不认识的序列名直接拒绝——四种都写成可反跑的用例。
 */
const DAY = 86_400_000
const T0 = Date.parse('2026-12-09T00:00:00.000Z')

function seeded(series: readonly string[]): ReturnType<typeof createMacroMarketStore> {
  const store = createMacroMarketStore(':memory:')
  store.append(series.flatMap((id, index) => [0, 1, 2].map((offset) => ({
    series: id,
    atMs: T0 + (offset + index) * DAY,
    value: 3 + offset * 0.1,
    observedAtMs: Date.parse('2026-12-12T00:00:00.000Z')
  }))))
  return store
}

describe('macro series readings query', () => {
  it('认识的序列给最近 N 条，新的在前，带观测日与单位', () => {
    const query = createMacroSeriesReadingsQuery({ store: seeded(['credit-spread-hy']) })
    const result = query.recent({ series: 'credit-spread-hy', limit: 2 })
    if (result.state !== 'available') throw new Error('must be available')
    expect(result.unit).toBe('percent')
    expect(result.readings.map((row) => row.date)).toEqual(['2026-12-11', '2026-12-10'])
    expect(result.readings[0]!.value).toBeCloseTo(3.2)
    expect(result.readings[0]!.observedAt).toBe('2026-12-12T00:00:00.000Z')
  })

  it('认识但没有行是空态，不是读不到，也不是 0', () => {
    const query = createMacroSeriesReadingsQuery({ store: seeded(['vix']) })
    expect(query.recent({ series: 'credit-spread-ig' })).toEqual({
      state: 'unavailable', series: 'credit-spread-ig', reasonCode: 'no-readings'
    })
  })

  it('库读失败是错误态：与空态分开', () => {
    const query = createMacroSeriesReadingsQuery({
      store: { recent: () => { throw new Error('db is locked') } }
    })
    expect(query.recent({ series: 'vix' })).toEqual({ state: 'unavailable', series: 'vix', reasonCode: 'read-failed' })
  })

  it('不认识的序列名直接拒绝，不当作「暂时没有」', () => {
    const query = createMacroSeriesReadingsQuery({ store: seeded(['vix']) })
    expect(query.recent({ series: 'not-a-series' })).toEqual({
      state: 'unavailable', series: 'not-a-series', reasonCode: 'unknown-series'
    })
    expect(query.recent({ series: 'vix', limit: 0 }).state === 'unavailable').toBe(true)
    expect(query.recent({ series: 'vix', limit: 10_000 }).state === 'unavailable').toBe(true)
    expect(query.recent(null).state === 'unavailable').toBe(true)
  })

  it('利率曲线那 19 条也从同一个口取（不是只服务新加的四条）', () => {
    const query = createMacroSeriesReadingsQuery({ store: seeded(['ust-10y']) })
    const result = query.recent({ series: 'ust-10y', limit: 1 })
    expect(result.state === 'available' ? result.readings[0]!.value : undefined).toBeCloseTo(3.2)
  })

  it('财政部每日报表的 tga 走同一个口，单位 USD', () => {
    const query = createMacroSeriesReadingsQuery({ store: seeded(['tga']) })
    const result = query.recent({ series: 'tga', limit: 1 })
    if (result.state !== 'available') throw new Error('must be available')
    expect(result.unit).toBe('usd')
    expect(result.readings[0]!.value).toBeCloseTo(3.2)
  })
})
