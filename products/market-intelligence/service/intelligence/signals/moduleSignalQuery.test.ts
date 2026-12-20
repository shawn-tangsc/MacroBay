import { describe, expect, it, vi } from 'vitest'

import { isModuleSignal } from '@capabilities/briefing/browser'
import { withRuleWindow } from '@capabilities/shared-contracts'
import { createEtfFlowAnomalySignalQuery } from '@capabilities/funds-ledger/browser'
import { createCalendarSignalQuery } from '@capabilities/event-watch/browser'
import { createFundingSignFlipSignalQuery, createOpenInterestSignalQuery } from '@capabilities/derivatives/browser'

const asOf = '2026-10-31T14:45:00.000Z'

describe('module signal query', () => {
  it('asks the panel query once, for the window the card is showing', async () => {
    const readHistory = vi.fn(async () => ({
      state: 'available' as const, asOf, window: '24h' as const, btc: [], eth: [],
      liquidationHints: [{ observedAt: '2026-10-31T14:30:00.000Z', asset: 'btc' as const, direction: 'long' as const, dropPct: -2.6, volumeMultiple: 3.2, notionalUsd: 7.4e9 }],
      liquidationHintsState: 'available' as const
    }))
    const signals = await createOpenInterestSignalQuery({ readHistory }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    // 判定窗口固定 24 小时，不跟卡片页签（用户 2026-11-08 10:4x 定）。
    expect(readHistory).toHaveBeenCalledWith({ asOf, window: '24h' })
    expect(signals).toHaveLength(1)
    expect(signals[0]).toMatchObject({ ruleId: 'oi-liquidation-proxy', severity: 'high' })
    expect(isModuleSignal(signals[0])).toBe(true)
  })

  it('turns a thrown read into a failed-read signal, never into silence', async () => {
    const readHistory = vi.fn(async () => { throw new Error('store down') })
    const signals = await createOpenInterestSignalQuery({ readHistory }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
  })

  it('passes on a quiet market as no signals at all', async () => {
    const signals = await createOpenInterestSignalQuery({
      readHistory: async () => ({
        state: 'available', asOf, window: '24h', btc: [], eth: [], liquidationHintsState: 'available'
      })
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toEqual([])
  })
})

describe('funding sign flip signal query', () => {
  const settlements = (btc: readonly [number, number], eth: readonly [number, number]) => ({
    state: 'available' as const,
    asOf,
    btc: [
      { observedAt: '2026-10-30T16:00:00.000Z', ratePercent: btc[0] },
      { observedAt: '2026-10-31T00:00:00.000Z', ratePercent: btc[1] }
    ],
    eth: [
      { observedAt: '2026-10-30T16:00:00.000Z', ratePercent: eth[0] },
      { observedAt: '2026-10-31T00:00:00.000Z', ratePercent: eth[1] }
    ]
  })

  it('reads the same settlement points the funding card draws, two settlements wide', async () => {
    const readHistory = vi.fn(async () => settlements([0.012, -0.021], [0.004, 0.008]))
    const entries = await createFundingSignFlipSignalQuery({ readHistory }).query({ asOf })
    expect(readHistory).toHaveBeenCalledWith({ asOf })
    expect(entries).toHaveLength(1)
    // 窗口是两个结算点：规则比较的就是相邻两点，给多了会让牌子说一个规则没读的窗口。
    expect(entries[0]!.window).toEqual({
      unit: 'buckets',
      amount: 2,
      bucketMs: 8 * 60 * 60 * 1_000,
      upperBoundMs: 16 * 60 * 60 * 1_000
    })
    expect(entries[0]!.signal).toMatchObject({ moduleId: 'funding-rate', ruleId: 'funding-sign-flip', asset: 'btc', severity: 'medium' })
    expect(isModuleSignal(entries[0]!.signal)).toBe(true)
  })

  it('turns a thrown read into failed-read signals, never into silence', async () => {
    const readHistory = vi.fn(async () => { throw new Error('store down') })
    const signals = await createFundingSignFlipSignalQuery({ readHistory }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
  })
})

describe('calendar signal query', () => {
  const release = (overrides: Record<string, unknown> = {}) => ({
    eventKey: 'us-ppi-yoy-2026-10', releaseGroupKey: 'us-ppi-yoy', eventFamily: 'economic-indicator',
    titleKey: 'ppi', countryCode: 'US', importance: 'high', periodKey: '2026-10',
    lifecycleState: 'released', coverage: 'available',
    scheduledDate: '2026-10-31', scheduledAt: '2026-10-31T12:30:00.000Z',
    releaseTimeSource: 'official', detectedAt: '2026-10-31T12:31:00.000Z',
    actual: { displayValue: '5.0%' }, previous: { displayValue: '4.8%' }, consensus: { displayValue: '4.4%' },
    consensusState: 'available', surprise: 'beat', providerIds: ['0xrouter'], caveats: [],
    ...overrides
  } as never)

  it('turns a release from this window into one signal that leaves the trigger with the calendar', async () => {
    const signals = await createCalendarSignalQuery({ readObservations: async () => [release()] }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toHaveLength(1)
    expect(signals[0]).toMatchObject({ moduleId: 'macro-calendar', severity: 'high', triggerOwner: 'calendar.refresh' })
    expect(isModuleSignal(signals[0])).toBe(true)
  })

  it('does not replay an old release onto today', async () => {
    // Three weeks back: the analysis treats this as history, and the chip must not call it news.
    const signals = await createCalendarSignalQuery({
      readObservations: async () => [release({ scheduledAt: '2026-10-10T12:30:00.000Z', detectedAt: '2026-10-10T12:31:00.000Z' })]
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toEqual([])
  })

  it('reports a failed read as unavailable instead of a quiet market', async () => {
    const signals = await createCalendarSignalQuery({
      readObservations: async () => { throw new Error('calendar down') }
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(signals).toHaveLength(1)
    expect(signals[0]!.readiness).toBe('unavailable')
    expect(isModuleSignal(signals[0])).toBe(true)
  })
})

describe('ETF flow anomaly signal query', () => {
  /** 从 2026-08-03 起的工作日：基线 20 天 + 窗口 3 天。 */
  const DAYS = (() => {
    const days: string[] = []
    let instant = Date.parse('2026-08-03T00:00:00.000Z')
    while (days.length < 23) {
      const day = new Date(instant).toISOString().slice(0, 10)
      const weekday = new Date(instant).getUTCDay()
      if (weekday !== 0 && weekday !== 6) days.push(day)
      instant += 86_400_000
    }
    return days
  })()
  const asOf = '2026-09-04T06:00:00.000Z'
  const BASELINE_USD = 50_000_000
  const flows = (window: readonly number[]) => [...Array.from({ length: 20 }, () => BASELINE_USD), ...window]
  const rows = (values: readonly number[]) => values.map((netFlowUsd, index) => ({
    tradingDate: DAYS[index]!, netFlowUsd, observedAt: `${DAYS[index]}T00:00:00.000Z`
  }))
  const snapshot = (btcWindow: readonly number[], ethWindow: readonly number[]) => ({
    state: 'available' as const,
    asOf,
    etf: {
      state: 'available' as const,
      schemaVersion: 1 as const,
      sourceId: '0xrouter' as const,
      windowEnd: DAYS.at(-1)!,
      verifiedAt: asOf,
      btc: { asset: 'BTC' as const, rows: rows(flows(btcWindow)) },
      eth: { asset: 'ETH' as const, rows: rows(flows(ethWindow)) }
    },
    coreStablecoins: {},
    conclusion: 'partial' as const
  } as never)

  // 牌子与表格读同一份快照：这条腿判的就是面板画的那些行，不另开一次读。
  it('judges the same snapshot the card draws, one signal per asset', async () => {
    const readSnapshot = vi.fn(async () => snapshot([-40_000_000, -50_000_000, -60_000_000], [10_000_000, -20_000_000, -30_000_000]))
    const signals = await createEtfFlowAnomalySignalQuery({ readSnapshot }).query({ asOf }).then(entries => entries.map(entry => entry.signal))

    expect(readSnapshot).toHaveBeenCalledWith({ asOf })
    expect(signals).toHaveLength(1)
    expect(signals[0]).toMatchObject({ moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc', severity: 'medium', readiness: 'available' })
    // 信号描述的是流水所属的交易日，不是这次读取发生的时刻。
    expect(signals[0]).toMatchObject({ observedAt: `${DAYS.at(-1)}T00:00:00.000Z` })
    expect(isModuleSignal(signals[0])).toBe(true)

    // 同一交易日再读一次：还是那一条，去重键不变——不会因为读了两遍就多出一次信号。
    const again = await createEtfFlowAnomalySignalQuery({ readSnapshot }).query({ asOf }).then(entries => entries.map(entry => entry.signal))
    expect(again.filter(signal => signal.asset === 'btc')).toHaveLength(1)
    expect(again.map(signal => signal.dedupeKey)).toEqual(signals.map(signal => signal.dedupeKey))
  })

  it('says the window is not complete instead of calling two days a three-day reading', async () => {
    const full = snapshot([-40_000_000], [-40_000_000]) as { etf: { btc: { rows: readonly unknown[] }; eth: { rows: readonly unknown[] } } }
    const twoDays = {
      ...full,
      etf: {
        ...full.etf,
        btc: { ...full.etf.btc, rows: full.etf.btc.rows.slice(-2) },
        eth: { ...full.etf.eth, rows: full.etf.eth.rows.slice(-2) }
      }
    }
    const signals = await createEtfFlowAnomalySignalQuery({
      readSnapshot: async () => twoDays as never
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))

    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
    // 两天的和可以带着，但分母必须说 2/3：把两天写成「三日」才是错的。
    expect(signals.every(signal => signal.values.coveredDays === 2 && signal.values.requiredDays === 3)).toBe(true)
  })

  it('turns a failed read into unavailable signals, never into a quiet market', async () => {
    const signals = await createEtfFlowAnomalySignalQuery({
      readSnapshot: async () => { throw new Error('store down') }
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))

    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
    expect(signals.every(signal => signal.values.coveredDays === 0)).toBe(true)
  })

  it('reports an unavailable ETF snapshot as unreadable, not as silence', async () => {
    const signals = await createEtfFlowAnomalySignalQuery({
      readSnapshot: async () => ({ state: 'available', asOf, etf: { state: 'unavailable' }, coreStablecoins: {}, conclusion: 'unavailable' } as never)
    }).query({ asOf }).then(entries => entries.map(entry => entry.signal))

    expect(signals).toHaveLength(2)
    expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
  })
})

describe('the window travels with the signal', () => {
  it('gives each leg its own rule window, never a default', async () => {
    const oi = await createOpenInterestSignalQuery({
      readHistory: async () => ({
        state: 'available', asOf, window: '24h', btc: [], eth: [],
        liquidationHints: [{ observedAt: '2026-10-31T14:30:00.000Z', asset: 'btc' as const, direction: 'long' as const, dropPct: -2.6, volumeMultiple: 3.2, notionalUsd: 7.4e9 }],
        liquidationHintsState: 'available' as const
      })
    }).query({ asOf })
    expect(oi[0]!.window).toEqual({ unit: 'buckets', amount: 1, bucketMs: 15 * 60 * 1_000, upperBoundMs: 15 * 60 * 1_000 })

    const etf = await createEtfFlowAnomalySignalQuery({
      readSnapshot: async () => ({ state: 'unavailable', reason: 'store-error' } as never)
    }).query({ asOf })
    // Even an unreadable snapshot keeps the rule's own window: the chip says which period it failed
    // to read, and a default window would quietly change that sentence.
    expect(etf.length).toBeGreaterThan(0)
    expect(etf.every(entry => entry.window.unit === 'trading-days' && entry.window.amount === 3)).toBe(true)
  })

  it('drops a signal whose cadence cannot express the rule amount instead of inventing a window', async () => {
    const broken = [{ version: '1', moduleId: 'open-interest' as const, ruleId: 'oi-liquidation-proxy', asset: 'btc' as const, severity: 'high' as const, observedAt: asOf, cadence: { kind: 'intraday' as const, bucketMs: 0 }, values: {}, dedupeKey: 'k', readiness: 'available' as const, triggerOwner: 'module-signal' as const }]
    expect(withRuleWindow(broken, 1)).toEqual([])
  })
})
