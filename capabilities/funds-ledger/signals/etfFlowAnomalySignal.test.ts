import { describe, expect, it } from 'vitest'

import { moduleSignalContract, signalWindow } from '@capabilities/shared-contracts'
import { etfFlowAnomalyPolicy } from '../contracts/etfFlows'
import {
  buildEtfFlowAnomalySignal,
  etfFlowAnomalySignalPolicy,
  etfFlowSettlePolicy,
  settledEtfFlowRows
} from './etfFlowAnomalySignal'

/**
 * 判定口径（2026-11-28 用户定）：
 * - 基线 = 窗口之前 20 个交易日的单日净流绝对值中位数；
 * - 三日累计 ÷ 基线 ≥ 2.5 → medium，≥ 4 → high；
 * - 单日净流 ÷ 基线 ≥ 2 → 也触发（加速度）；
 * - 双向、窗口必须连续、基线不足 → unavailable。
 */

const BASELINE_USD = 50_000_000

/** 从 2026-09-01 起的工作日（跳过周末；9-07 劳工节单独剔除）。 */
function weekdaysFrom(startIso: string, count: number, skip: readonly string[] = []): string[] {
  const days: string[] = []
  let instant = Date.parse(`${startIso}T00:00:00.000Z`)
  while (days.length < count) {
    const day = new Date(instant).toISOString().slice(0, 10)
    const weekday = new Date(instant).getUTCDay()
    if (weekday !== 0 && weekday !== 6 && !skip.includes(day)) days.push(day)
    instant += 86_400_000
  }
  return days
}

const TRADING_DAYS = weekdaysFrom('2026-09-01', 23, ['2026-09-07'])

function rowsFor(windowFlows: readonly number[], options: Readonly<{ baselineDays?: number; dropIndex?: number }> = {}) {
  const baselineDays = options.baselineDays ?? etfFlowAnomalyPolicy.baselineDays
  const days = TRADING_DAYS.slice(0, baselineDays + 3)
  const baseline = days.slice(0, baselineDays).map(tradingDate => ({ tradingDate, netFlowUsd: BASELINE_USD, observedAt: `${tradingDate}T00:00:00.000Z` }))
  const window = days.slice(baselineDays).map((tradingDate, index) => ({ tradingDate, netFlowUsd: windowFlows[index]!, observedAt: `${tradingDate}T00:00:00.000Z` }))
  const rows = [...baseline, ...window].filter((_, index) => index !== options.dropIndex)
  return { rows, asOf: '2026-10-06T06:00:00.000Z' }
}

const signalFor = (windowFlows: readonly number[], options: Parameters<typeof rowsFor>[1] = {}) =>
  buildEtfFlowAnomalySignal({ asset: 'btc', rows: rowsFor(windowFlows, options).rows, asOf: rowsFor(windowFlows, options).asOf })

describe('ETF flow anomaly rule', () => {
  it('fires at exactly 2.5× the asset’s own baseline, as medium', () => {
    const signal = signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 0.5])!
    expect(signal.version).toBe(moduleSignalContract.version)
    expect(signal).toMatchObject({ moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc', severity: 'medium', readiness: 'available' })
    expect(signal.values.multiple).toBeCloseTo(-2.5)
  })

  it('does not speak below 2.5× — a quiet stretch is not an event', () => {
    expect(signalFor([20_000_000, 40_000_000, 60_000_000])).toBeUndefined()
  })

  it('escalates to high at 4× and checks the boundary itself', () => {
    const high = signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 2])!
    expect(high.severity).toBe('high')
    expect(high.values.multiple).toBeCloseTo(-4)
    // 差一点：3.99 倍仍是 medium。
    expect(signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 1.99])!.severity).toBe('medium')
  })

  it('judges inflows as well, with the same magnitude and the opposite sign', () => {
    const outflow = signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 2])!
    const inflow = signalFor([BASELINE_USD, BASELINE_USD, BASELINE_USD * 2])!
    expect(inflow.severity).toBe(outflow.severity)
    expect(inflow.values.multiple).toBeCloseTo(Math.abs(outflow.values.multiple))
    expect(inflow.values.cumulativeNetFlowUsd).toBeGreaterThan(0)
  })

  it('fires on acceleration alone: one day at 2.2× the baseline, three days only 2.2× in total', () => {
    const signal = signalFor([0, 0, -110_000_000])!
    expect(signal.values.multiple).toBeCloseTo(-2.2)
    expect(signal.values.singleDayMultiple).toBeCloseTo(-2.2)
    expect(signal.severity).toBe('medium')
  })

  it('reads the baseline as the median of absolute daily flows, so one extreme day does not move it', () => {
    const { rows, asOf } = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])
    const mutated = rows.map((row, index) => index === 3 ? { ...row, netFlowUsd: -670_000_000 } : row)
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows: mutated, asOf })!
    expect(signal.values.baselineUsd).toBe(BASELINE_USD)
  })

  it('answers unavailable — not a shorter window — when only two days of flows exist', () => {
    const { rows, asOf } = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])
    const twoDays = rows.slice(-2)
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows: twoDays, asOf })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.coveredDays).toBe(2)
    expect(signal.values.requiredDays).toBe(3)
    expect(signal.values.cumulativeNetFlowUsd).toBeUndefined()
  })

  it('refuses to sum across a missing trading day, even though three rows are present', () => {
    // 窗口是最后三天；删掉中间那天，再补一行更早的日子把行数凑回三行。
    const { rows, asOf } = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])
    const windowStart = rows.length - 3
    const withGap = rows.filter((_, index) => index !== windowStart + 1)
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows: withGap, asOf })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.coveredDays).toBe(1)
    expect(signal.values.cumulativeNetFlowUsd).toBeUndefined()
  })

  it('does not count a market holiday as a gap: Thanksgiving 2026 is closed, not missing', () => {
    // 2026-11-26 感恩节休市；窗口 = 11-25、11-27、11-30，三天连续交易日。
    const baselineDays = weekdaysFrom('2026-10-26', 20)
    const windowDays = ['2026-11-25', '2026-11-27', '2026-11-30']
    const rows = [...baselineDays, ...windowDays]
      .map(tradingDate => ({ tradingDate, netFlowUsd: -BASELINE_USD, observedAt: `${tradingDate}T00:00:00.000Z` }))
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-12-02T06:00:00.000Z' })!
    expect(signal.readiness).toBe('available')
    expect(signal.severity).toBe('medium')
  })

  it('answers unavailable while the baseline is shallower than 20 trading days', () => {
    const { rows, asOf } = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD], { baselineDays: 10 })
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.baselineUsd).toBeUndefined()
    expect(signal.values.cumulativeNetFlowUsd).toBeUndefined()
  })

  it('says nothing at all without any settled row: there is no day to bucket on', () => {
    expect(buildEtfFlowAnomalySignal({ asset: 'btc', rows: [], asOf: '2026-10-06T06:00:00.000Z' })).toBeUndefined()
  })

  it('names the days it summed rather than the day it ran, and buckets on that day', () => {
    const signal = signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])!
    expect(signal.observedAt).toBe(`${TRADING_DAYS[22]}T00:00:00.000Z`)
    expect(signal.dedupeKey).toBe(`etf-flows:etf-flow-anomaly:btc:${TRADING_DAYS[22]}`)
  })

  it('keys each asset separately and declares a three-trading-day window', () => {
    const { rows, asOf } = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])
    const eth = buildEtfFlowAnomalySignal({ asset: 'eth', rows, asOf })!
    expect(eth.dedupeKey).toContain(':eth:')
    expect(signalWindow(eth.cadence, etfFlowAnomalyPolicy.windowDays)).toMatchObject({ unit: 'trading-days', amount: 3 })
  })

  it('keeps the rule name independent of its module', () => {
    expect(etfFlowAnomalySignalPolicy.ruleId).toBe('etf-flow-anomaly')
    expect(etfFlowAnomalySignalPolicy.moduleId).toBe('etf-flows')
  })

  it('carries the coverage numbers rather than a completeness flag', () => {
    const signal = signalFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])!
    expect(signal.values).toMatchObject({ coveredDays: 3, requiredDays: 3, windowDays: 3 })
  })
})

describe('judging only settled trading days', () => {
  const rows = [
    { tradingDate: '2026-11-04', netFlowUsd: 74_600_000, observedAt: '2026-11-04T00:00:00.000Z' },
    { tradingDate: '2026-11-05', netFlowUsd: -430_200_000, observedAt: '2026-11-05T00:00:00.000Z' },
    { tradingDate: '2026-11-06', netFlowUsd: -411_900_000, observedAt: '2026-11-06T00:00:00.000Z' }
  ]

  it('starts the clock at the trading day boundary, not at a close', () => {
    expect(settledEtfFlowRows([rows[0]!], '2026-11-05T05:59:59.000Z')).toEqual([])
    expect(settledEtfFlowRows([rows[0]!], '2026-11-05T06:00:00.000Z')).toHaveLength(1)
    expect(etfFlowSettlePolicy.settleMs).toBe(30 * 60 * 60 * 1_000)
  })

  it('never judges the newest day while it is still being revised', () => {
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-11-06T04:52:00.000Z' })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.coveredDays).toBeLessThan(3)
  })

  it('judges once the three days have settled — and still says unavailable when the baseline is too shallow', () => {
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-11-07T06:00:00.000Z' })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.coveredDays).toBe(3)
    expect(signal.values.baselineUsd).toBeUndefined()
  })
})

describe('freshness upper bound', () => {
  // 最新已定稿交易日 = 2026-10-02；asOf 与它的自然日差决定还能不能判。
  const rows = rowsFor([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD]).rows

  it('still judges a source whose newest settled day is exactly six days old', () => {
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-10-08T06:00:00.000Z' })!
    expect(signal.readiness).toBe('available')
    expect(signal.severity).toBe('medium')
  })

  it('answers unavailable, with no amounts, once the newest settled day is seven days old', () => {
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-10-09T06:00:00.000Z' })!
    expect(signal.readiness).toBe('unavailable')
    expect(signal.values.coveredDays).toBe(0)
    expect(signal.values.cumulativeNetFlowUsd).toBeUndefined()
    expect(signal.values.multiple).toBeUndefined()
  })

  it('keeps the stale bucket on the newest settled day, so a dead source does not re-alert daily', () => {
    const first = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-10-09T06:00:00.000Z' })!
    const later = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: '2026-10-20T06:00:00.000Z' })!
    expect(later.dedupeKey).toBe(first.dedupeKey)
  })
})
