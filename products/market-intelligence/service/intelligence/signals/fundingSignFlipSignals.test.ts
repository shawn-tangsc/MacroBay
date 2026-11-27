import { afterEach, describe, expect, it, vi } from 'vitest'

import { isModuleSignal } from '../../../contracts/moduleSignal'
import type { FundingRateHistoryResult } from '../../../contracts/intelligenceQueryContracts'
import { fundingSignFlipRule, fundingSignFlipSignalsFromHistory } from './fundingSignFlipSignals'

const asOf = '2026-11-27T08:10:00.000Z'
const point = (observedAt: string, ratePercent: number) => ({ observedAt, ratePercent })

const reading = (btc: readonly { observedAt: string; ratePercent: number }[], eth: readonly { observedAt: string; ratePercent: number }[]): FundingRateHistoryResult =>
  ({ state: 'available', asOf, btc, eth })

describe('funding sign flip signals', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('turns one asset’s flip into a signal the scan can queue', () => {
    const signals = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', 0.012), point('2026-11-27T00:00:00.000Z', -0.021)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    expect(signals).toHaveLength(1)
    const signal = signals[0]!
    expect(signal.moduleId).toBe('funding-rate')
    expect(signal.ruleId).toBe('funding-sign-flip')
    expect(signal.asset).toBe('btc')
    expect(signal.severity).toBe('medium')
    expect(signal.values).toEqual({ ratePct: -0.021, previousRatePct: 0.012 })
    expect(signal.readiness).toBe('available')
    expect(signal.triggerOwner).toBe('module-signal')
    // 规则产出的形状必须过共享契约：moduleId 没登记时，牌子会画不出来而用例先红。
    expect(isModuleSignal(signal)).toBe(true)
    // 去重桶是一个 8 小时结算点，不是一个 15 分钟桶。
    expect(signal.dedupeKey).toBe('funding-rate:funding-sign-flip:btc:2026-11-27T00:00:00.000Z')
    expect(signal.cadence).toEqual({ kind: 'intraday', bucketMs: fundingSignFlipRule.bucketMs })
  })

  it('judges each asset on its own settlements', () => {
    const signals = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', 0.012), point('2026-11-27T00:00:00.000Z', -0.021)],
      [point('2026-11-26T16:00:00.000Z', 0.012), point('2026-11-27T00:00:00.000Z', -0.031)]
    ), asOf)
    expect(signals.map(signal => [signal.asset, signal.severity])).toEqual([['btc', 'medium'], ['eth', 'high']])
  })

  it('reports a failed read as unavailable for both assets, never as an empty list', () => {
    const signals = fundingSignFlipSignalsFromHistory({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' }, asOf)
    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
    expect(signals.map(signal => signal.asset)).toEqual(['btc', 'eth'])
    // 读不到不等于没有：一个空数组会让牌子和结论都说「费率没翻转」。
    expect(fundingSignFlipSignalsFromHistory({ state: 'empty', asOf }, asOf)).toHaveLength(2)
  })

  it('logs a named marker when the settlements cannot be judged, and still stays quiet', () => {
    const logged: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    const signals = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T08:00:00.000Z', 0.02), point('2026-11-27T00:00:00.000Z', -0.02)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    expect(signals).toHaveLength(0)
    expect(logged.map(line => JSON.parse(line))).toContainEqual({
      marker: 'MI_FUNDING_SIGN_FLIP_UNJUDGED',
      asset: 'btc',
      reason: 'pair-gap'
    })
  })

  it('does not log a marker for a quiet pair: no flip is not a data problem', () => {
    const logged: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    expect(logged).toEqual([])
  })
})