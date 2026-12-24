import { describe, expect, it } from 'vitest'

import { macroRatesAnalysisViewOf, percentileRankOf } from './macroRatesAnalysisView'

function windowOf(values: readonly number[]): readonly { period: string; value: number }[] {
  return values.map((value, index) => ({
    period: `2025-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
    value
  }))
}

function snapshotOf(readings: readonly Record<string, unknown>[], spreads: readonly Record<string, unknown>[] = []) {
  return {
    state: 'available' as const,
    asOf: '2026-12-24T12:00:00.000Z',
    readings: readings as never,
    spreads: spreads as never,
    caveats: ['official-daily-close']
  }
}

describe('macro rates compact analysis view', () => {
  it('经验分布分位：样本中 ≤ 当前值的占比，0–100 一位小数', () => {
    expect(percentileRankOf([1, 2, 3, 4], 2)).toBe(50)
    expect(percentileRankOf([1, 2, 3, 4], 0)).toBe(0)
    expect(percentileRankOf([1, 2, 3, 4], 5)).toBe(100)
    expect(percentileRankOf([1, 1, 2], 1)).toBe(66.7)
  })

  it('关键期限与价差：现值 / 上一交易日 / 1 日变动（bp）/ 1 年区间与分位；不返回原始 window', () => {
    const values = Array.from({ length: 70 }, (_unused, index) => 4 + index * 0.01)
    const view = macroRatesAnalysisViewOf(snapshotOf([
      { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.69, previous: 4.68, period: '2026-12-23', window: windowOf(values) },
      { seriesId: 'DFII10', metricKey: 'US_REAL_YIELD_10Y', actual: 1.9, previous: 1.95, period: '2026-12-23', window: windowOf(values.map((value) => value - 3)) }
    ], [
      { key: 'us10y-minus-us2y', actual: 0.69, previous: 0.68, period: '2026-12-23', window: windowOf(values.map((value) => value - 4)) }
    ]) as never)
    expect(view.state).toBe('available')
    if (view.state !== 'available') return
    expect(view.rows.map((row) => row.rowId)).toEqual(['10y', '10y2y', 'real'])
    const tenYear = view.rows[0]!
    expect(tenYear).toMatchObject({
      rowId: '10y', kind: 'yield', unit: 'percent', seriesId: 'DGS10', metricKey: 'US_10Y_YIELD',
      actual: 4.69, previous: 4.68, change1d: 1, period: '2026-12-23'
    })
    expect(tenYear.history).toMatchObject({
      state: 'available', windowTradingDays: 252, sampleSize: 70,
      range: { min: 4, max: 4.69 },
      currentPercentile: 100,
      change1d: { min: 1, max: 1, percentile: 100, sampleSize: 69 }
    })
    const spread = view.rows[1]!
    expect(spread).toMatchObject({
      rowId: '10y2y', kind: 'spread', unit: 'bp', key: 'us10y-minus-us2y',
      actual: 69, previous: 68, change1d: 1, period: '2026-12-23'
    })
    expect(spread.history).toMatchObject({
      state: 'available', range: { min: 0, max: 69 }, change1d: { min: 1, max: 1, percentile: 100, sampleSize: 69 }
    })
    // 模型侧拿到的只有紧凑行，没有 260 点原始窗口
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain('"window"')
    expect(serialized).not.toContain('"readings"')
  })

  it('样本少于 60 个交易日：不出一年区间与分位，写 history-sample-insufficient 缺口', () => {
    const values = Array.from({ length: 10 }, (_unused, index) => 4 + index * 0.01)
    const view = macroRatesAnalysisViewOf(snapshotOf([
      { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.09, previous: 4.08, period: '2026-12-23', window: windowOf(values) }
    ]) as never)
    expect(view.state).toBe('available')
    if (view.state !== 'available') return
    expect(view.rows[0]!.history).toEqual({
      state: 'unavailable', reason: 'history-sample-insufficient', sampleSize: 10, requiredSampleSize: 60
    })
  })

  it('缺 previous 时用窗口倒数第二天算 1 日变动；窗口只有一天时为 null 而不是 0', () => {
    const values = Array.from({ length: 60 }, (_unused, index) => 4 + index * 0.01)
    const twoDays = macroRatesAnalysisViewOf(snapshotOf([
      { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.09, period: '2026-12-23', window: windowOf(values) }
    ]) as never)
    expect(twoDays.state === 'available' && twoDays.rows[0]!.change1d).toBe(1)
    const oneDay = macroRatesAnalysisViewOf(snapshotOf([
      { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.09, period: '2026-12-23', window: windowOf([4.09]) }
    ]) as never)
    expect(oneDay.state === 'available' && oneDay.rows[0]!.change1d).toBeNull()
  })

  it('没有读数的行直接缺席；空快照为 empty；unavailable 原样', () => {
    const empty = macroRatesAnalysisViewOf(snapshotOf([]) as never)
    expect(empty).toMatchObject({ state: 'empty', rows: [] })
    expect(macroRatesAnalysisViewOf({ state: 'unavailable' })).toEqual({ state: 'unavailable' })
  })
})
