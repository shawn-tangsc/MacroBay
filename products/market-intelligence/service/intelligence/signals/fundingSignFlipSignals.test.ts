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
    expect(signal.values).toEqual({ ratePct: -0.021, previousRatePct: 0.012, turnedSign: -1 })
    expect(signal.readiness).toBe('available')
    expect(signal.triggerOwner).toBe('module-signal')
    // 规则产出的形状必须过共享契约：moduleId 没登记时，牌子会画不出来而用例先红。
    expect(isModuleSignal(signal)).toBe(true)
    // 去重桶是一个 8 小时结算点，不是一个 15 分钟桶。
    expect(signal.dedupeKey).toBe('funding-rate:funding-sign-flip:btc:2026-11-27T00:00:00.000Z')
    expect(signal.cadence).toEqual({ kind: 'intraday', bucketMs: fundingSignFlipRule.bucketMs })
  })

  it('gives one settlement one dedupe key even when two reports jitter by milliseconds', () => {
    // 容差判据引入的新风险：同一结算点两次上报毫秒不同，若不吸附就会算出两个去重键，
    // 同一件事被分析两遍——账本唯一键也挡不住，因为 changeHash 就是去重键。
    const signalsAt = (latestAt: string) => fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-27T00:00:00.000Z', 0.012), point(latestAt, -0.021)],
      [point('2026-11-27T00:00:00.000Z', 0.004), point('2026-11-27T08:00:00.000Z', 0.008)]
    ), asOf)
    const first = signalsAt('2026-11-27T08:00:00.003Z')
    const second = signalsAt('2026-11-27T08:00:00.917Z')
    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
    expect(first[0]!.observedAt).toBe('2026-11-27T08:00:00.000Z')
    expect(first[0]!.dedupeKey).toBe('funding-rate:funding-sign-flip:btc:2026-11-27T08:00:00.000Z')
    expect(first[0]!.dedupeKey).toBe(second[0]!.dedupeKey)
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

  it('records funding-off-grid when a settlement is more than a minute off the boundary', () => {
    const logged: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    const signals = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-27T00:00:00.000Z', 0.02), point('2026-11-27T08:30:00.000Z', -0.02)],
      [point('2026-11-27T00:00:00.000Z', 0.004), point('2026-11-27T08:00:00.000Z', 0.008)]
    ), asOf)
    expect(signals).toHaveLength(0)
    expect(logged.map(line => JSON.parse(line))).toContainEqual({
      marker: 'MI_FUNDING_SIGN_FLIP_UNJUDGED',
      asset: 'btc',
      reason: 'funding-off-grid'
    })
  })

  it('records funding-off-grid when a settlement is 90 seconds past the boundary', () => {
    // 一分钟内算同一结算点；差 90 秒就不算，且必须留下具名 marker 而不是安静。
    const logged: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    const signals = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-27T00:00:00.000Z', 0.02), point('2026-11-27T08:01:30.000Z', -0.02)],
      [point('2026-11-27T00:00:00.000Z', 0.004), point('2026-11-27T08:00:00.000Z', 0.008)]
    ), asOf)
    expect(signals).toHaveLength(0)
    expect(logged.map(line => JSON.parse(line))).toContainEqual({
      marker: 'MI_FUNDING_SIGN_FLIP_UNJUDGED',
      asset: 'btc',
      reason: 'funding-off-grid'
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
describe('殿上那一行的对象与摘要（Chief 2026-12-11）', () => {
  it('对象 = 币种 + 规则 + 带符号费率，摘要两行带前一结算点', () => {
    const [signal] = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', 0.012), point('2026-11-27T00:00:00.000Z', -0.021)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    expect(labelled(signal!).subjectLabel, '标题里必须读到币种与符号').toBe('BTC 永续 · 费率反转 -0.021%')
    expect(labelled(signal!).subjectSummary!.split('\n')).toHaveLength(2)
    expect(labelled(signal!).subjectSummary).toContain('费率由正转负（+0.012% → -0.021%/8h）')
    // 负费率：空头付钱给多头。是读数的含义，不是给读者的方向命令。
    expect(labelled(signal!).subjectSummary).toContain('空头付给多头')
    expect(labelled(signal!).subjectSummary).toContain('核对')
  })

  it('小的费率保留原始精度，不许被写成 0', () => {
    const [signal] = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', -0.003), point('2026-11-27T00:00:00.000Z', 0.004321)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    expect(labelled(signal!).subjectLabel).toBe('BTC 永续 · 费率反转 +0.004321%')
    expect(labelled(signal!).subjectSummary).toContain('由负转正')
  })

  it('前一结算点是很小的非零值也不许印成 0', () => {
    const [signal] = fundingSignFlipSignalsFromHistory(reading(
      [point('2026-11-26T16:00:00.000Z', -0.0000004), point('2026-11-27T00:00:00.000Z', 0.005)],
      [point('2026-11-26T16:00:00.000Z', 0.004), point('2026-11-27T00:00:00.000Z', 0.008)]
    ), asOf)
    // -0.0000004 是非零：6 位小数不够就继续加位，不许写成 0。
    expect(labelled(signal!).subjectSummary).toContain('-0.0000004%')
  })

  it('读不到就写没读到，不写 0', () => {
    const signals = fundingSignFlipSignalsFromHistory({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' }, asOf)
    expect(signals.map(signal => labelled(signal).subjectLabel)).toEqual(['BTC 永续 · 费率 · 这次没读到', 'ETH 永续 · 费率 · 这次没读到'])
    expect(signals.every(signal => !(labelled(signal).subjectSummary ?? '').includes('%'))).toBe(true)
  })


/**
 * 运行时事实断言：`subjectLabel`/`subjectSummary` 的契约字段由写点那一笔一起落地
 * （工作区在途），这里先不把用例绑在那份类型上，等契约入库后自动对齐。
 */
const labelled = (signal: unknown): { subjectLabel?: string; subjectSummary?: string } =>
  signal as { subjectLabel?: string; subjectSummary?: string }
})
