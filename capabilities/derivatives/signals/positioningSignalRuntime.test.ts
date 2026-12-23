import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import {
  buildPositioningTriggerNotification,
  createPositioningSignalProducer,
  createPositioningSignalSchedule,
  createPositioningTriggerRunner,
  moduleSignalOf,
  renderPositioningTrigger,
  type PositioningWorkRecord
} from './positioningSignalRuntime'
import { evaluateDailyTiers, evaluateLeadingTriggers, type PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'
import { readPositioningGateState, type PositioningSignalReads } from './positioningGateState'

const asOf = '2026-12-24T01:15:00.000Z'

const fact = (metric: string, subject: string, value: number | string, unit: string | null = 'percent') => ({
  metric, subject, value, unit, observedAt: '2026-12-24T01:00:00.000Z', asOf, sourceId: 'binance-futures-positioning'
})

const facts = [
  fact('open-interest-change-24h-pct', 'BTC', 1.66),
  fact('price-return-24h', 'BTC', 3.7),
  fact('open-interest-change-4h-pct', 'BTC', 2.4),
  fact('open-interest-change-4h-percentile', 'BTC', 96),
  fact('funding-rate-percent', 'BTC', 0.032),
  fact('funding-rate-percentile', 'BTC', 97),
  fact('long-short-ratio-top-position-percentile', 'BTC', 93),
  fact('open-interest-change-24h-pct', 'ETH', -3.1),
  fact('price-return-24h', 'ETH', 2.3)
]

function readsOf(overrides: Partial<PositioningSignalReads> = {}): PositioningSignalReads {
  return {
    buildFacts: async () => facts,
    readPrice4hPct: async () => ({ BTC: 2.1 }),
    readOpenInterestChange15mPct: async () => ({}),
    readRatios: async () => ({
      BTC: { topPositions: 1.48, previousTopPositions: 1.4, allAccounts: 1.4, previousAllAccounts: 1.4 }
    }),
    ...overrides
  }
}

describe('positioning trigger state and signals', () => {
  it('builds the gate state from facts + supplements, missing stays undefined', async () => {
    const { state } = await readPositioningGateState(readsOf(), asOf)
    expect(state.assets.BTC).toMatchObject({
      openInterestChange24hPct: 1.66, priceReturn24hPct: 3.7,
      openInterestChange4hPct: 2.4, openInterestChange4hPercentile: 96,
      fundingRatePct: 0.032, fundingRatePercentile: 97,
      ratioTopPositions: 1.48, ratioTopPositionsPercentile: 93, priceReturn4hPct: 2.1
    })
    expect(state.assets.ETH.fundingRatePct).toBeUndefined()
    expect(state.assets.ETH.openInterestChange4hPct).toBeUndefined()
  })

  it('turns hits into module signals with the shared dedupe key and triggerOwner', () => {
    return readPositioningGateState(readsOf(), asOf).then(({ state }) => {
      const { hits } = evaluateLeadingTriggers(state)
      const signals = hits.map(moduleSignalOf).filter((signal): signal is NonNullable<typeof signal> => signal !== undefined)
      expect(signals.length).toBeGreaterThan(0)
      for (const signal of signals) {
        expect(signal.triggerOwner).toBe('module-signal')
        expect(signal.readiness).toBe('available')
        expect(signal.dedupeKey).toContain(`${signal.moduleId}:${signal.ruleId}:${signal.asset}:`)
        expect(['medium', 'high']).toContain(signal.severity)
      }
    })
  })

  it('builds a notification reusing signal.triggered and moduleSignal dedupe', async () => {
    const { state } = await readPositioningGateState(readsOf(), asOf)
    const hit = evaluateLeadingTriggers(state).hits.find(entry => entry.triggerType === 'crowd-buildup')!
    const request = buildPositioningTriggerNotification(hit)
    expect(request.eventTypeId).toBe('market-intelligence.signal.triggered')
    expect(request.dedupeVars).toEqual({
      builder: 'moduleSignal', moduleId: 'open-interest', ruleId: 'crowd-buildup', asset: 'btc', cadence: 'intraday'
    })
    expect(request.rendered?.['zh-CN']?.title).toBe('🐶 戌狗 · BTC 永续 · 多头拥挤')
    expect(request.rendered?.['en-US']?.title).toBe('🐶 Dog · BTC perpetual · Crowding building (longs)')
    expect(request.rendered?.['en-US']?.body).not.toMatch(/[\u4e00-\u9fff]/u)
  })

  it('producer returns leading signals and a cross-tier signal only when tiers crossed', async () => {
    const producer = createPositioningSignalProducer({
      reads: readsOf(), now: () => asOf, readPreviousTiers: async () => undefined
    })
    const first = await producer.query({ asOf })
    expect(first.some(signal => signal.ruleId === 'crowd-buildup')).toBe(true)
    expect(first.some(signal => signal.ruleId === 'new-long')).toBe(true)
    expect(first.some(signal => signal.ruleId === 'positioning-reading-cross')).toBe(false)

    const { state } = await readPositioningGateState(readsOf(), asOf)
    const current = evaluateDailyTiers(state)
    const previous = {
      BTC: { ...current.BTC, positionState: { state: 'short-covering' as const, missing: [], inputs: {} } },
      ETH: { ...current.ETH }
    }
    const crossed = createPositioningSignalProducer({
      reads: readsOf(), now: () => asOf, readPreviousTiers: async () => previous
    })
    const second = await crossed.query({ asOf })
    expect(second.filter(signal => signal.ruleId === 'positioning-reading-cross').map(signal => signal.asset)).toEqual(['btc'])
  })
})

describe('notification copy is language-complete', () => {
  const hitOf = (
    triggerType: PositioningTriggerHit['triggerType'],
    extra: Partial<PositioningTriggerHit> = {}
  ): PositioningTriggerHit => ({
    triggerType, asset: 'BTC', strength: 'medium', observedAt: asOf,
    bucketMs: 15 * 60_000, moduleId: 'open-interest', values: {}, ...extra
  })
  const cases: ReadonlyArray<readonly [PositioningTriggerHit, string]> = [
    [hitOf('crowd-buildup', { side: 'long', bucketMs: 4 * 60 * 60_000 }), '多头拥挤'],
    [hitOf('crowd-buildup', { side: 'short', bucketMs: 4 * 60 * 60_000 }), '空头拥挤'],
    [hitOf('liq-band-near', { side: 'below' }), '临近强平带'],
    [hitOf('funding-pre-settlement', { moduleId: 'funding-rate', bucketMs: 8 * 60 * 60_000 }), '结算前预估费率'],
    [hitOf('new-long', { bucketMs: 4 * 60 * 60_000 }), '新多进场'],
    [hitOf('new-short', { bucketMs: 4 * 60 * 60_000 }), '新空在堆'],
    [hitOf('short-covering', { bucketMs: 4 * 60 * 60_000 }), '空头回补'],
    [hitOf('divergence', { bucketMs: 60 * 60_000 }), '大户与散户背离']
  ]

  it('english signal titles and bodies contain no CJK; chinese titles keep their names', () => {
    for (const [hit, zhName] of cases) {
      const rendered = renderPositioningTrigger(hit)
      expect(rendered['zh-CN']!.title, hit.triggerType).toContain(zhName)
      expect(rendered['en-US']!.title, hit.triggerType).not.toMatch(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/u)
      expect(rendered['en-US']!.body, hit.triggerType).not.toMatch(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/u)
      expect(rendered['en-US']!.reason, hit.triggerType).not.toMatch(/[\u3400-\u9fff]/u)
    }
  })

  it('english titles carry the english trigger names', () => {
    const expected: ReadonlyArray<readonly [PositioningTriggerHit, string]> = [
      [cases[0]![0], 'Crowding building (longs)'],
      [cases[1]![0], 'Crowding building (shorts)'],
      [cases[2]![0], 'Liquidation band nearby'],
      [cases[3]![0], 'Pre-settlement funding'],
      [cases[4]![0], 'New longs entering'],
      [cases[5]![0], 'New shorts building'],
      [cases[6]![0], 'Short covering'],
      [cases[7]![0], 'Smart money vs crowd divergence']
    ]
    for (const [hit, name] of expected) {
      expect(renderPositioningTrigger(hit)['en-US']!.title).toContain(name)
    }
  })
})

describe('positioning trigger runner', () => {
  it('writes work records for hits + daily reading, notifies hits only', async () => {
    const records: PositioningWorkRecord[] = []
    const submit = vi.fn(async () => ({ state: 'accepted' } as never))
    const writePreviousTiers = vi.fn(async () => undefined)
    const runner = createPositioningTriggerRunner({
      reads: readsOf(), now: () => asOf, submit,
      writeRecord: record => { records.push(record) },
      readPreviousTiers: async () => undefined,
      writePreviousTiers
    })
    const result = await runner.run()
    expect(result.hits).toBe(2)
    expect(submit).toHaveBeenCalledTimes(2)
    expect(records.filter(record => record.event === 'finish')).toHaveLength(4)
    const hitRecord = records.find(record => record.workKey.startsWith('positioning:crowd-buildup:'))!
    expect(hitRecord.titleParams).toEqual({ object: 'BTC 永续 · 多头拥挤' })
    expect(hitRecord.payload?.gate).toMatchObject({ triggerType: 'crowd-buildup', strength: 'high', moduleId: 'open-interest' })
    expect(hitRecord.payload?.judgement).toMatchObject({ schemaVersion: 1, triggerType: 'crowd-buildup', triggerStrength: 'high' })
    const daily = records.filter(record => record.workKey.startsWith('positioning:daily:'))
    expect(daily).toHaveLength(2)
    expect(daily[0]!.payload?.daily).toMatchObject({ asset: 'BTC', full: false, positionState: 'new-long' })
    expect(writePreviousTiers).toHaveBeenCalledTimes(1)
  })

  it('writes failed + reason and sends nothing when the read fails', async () => {
    const records: PositioningWorkRecord[] = []
    const submit = vi.fn(async () => ({ state: 'accepted' } as never))
    const runner = createPositioningTriggerRunner({
      reads: null as never,
      now: () => asOf, submit,
      writeRecord: record => { records.push(record) },
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined
    })
    const result = await runner.run()
    expect(result.hits).toBe(0)
    expect(submit).not.toHaveBeenCalled()
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ event: 'fail', idempotencyKey: `positioning:run:${asOf}` })
    expect(records[0]!.payload).toMatchObject({ failed: true })
  })

  it('a rejected notification does not break the records or the run', async () => {
    const records: PositioningWorkRecord[] = []
    const submit = vi.fn(async () => { throw new Error('submit-down') })
    const runner = createPositioningTriggerRunner({
      reads: readsOf(), now: () => asOf, submit,
      writeRecord: record => { records.push(record) },
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined
    })
    const result = await runner.run()
    expect(result.records).toBe(4)
    expect(result.notified).toBe(0)
    expect(records.every(record => record.event === 'finish')).toBe(true)
  })
})

describe('positioning signal schedule', () => {
  it('registers the handler and schedule when the source is enabled, removes it when disabled', async () => {
    const handlers = new Map<string, unknown>()
    const setSchedule = vi.fn(async () => undefined)
    const removeSchedule = vi.fn(async () => undefined)
    const jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'> = {
      registerHandler: (id, handler) => { handlers.set(id, handler) },
      setSchedule: setSchedule as never,
      removeSchedule: removeSchedule as never
    }
    const enabled = createPositioningSignalSchedule({
      jobRuntime, run: async () => undefined, isEnabled: async () => true
    })
    await enabled.sync()
    expect(handlers.size).toBe(1)
    expect(setSchedule).toHaveBeenCalledWith(expect.objectContaining({
      id: 'market-intelligence.positioning-signals',
      owner: 'capability', capabilityId: 'derivatives',
      trigger: expect.objectContaining({ kind: 'interval', intervalMs: 15 * 60_000 })
    }))
    expect(removeSchedule).not.toHaveBeenCalled()

    const disabled = createPositioningSignalSchedule({
      jobRuntime, run: async () => undefined, isEnabled: async () => false
    })
    await disabled.sync()
    expect(removeSchedule).toHaveBeenCalledWith('market-intelligence.positioning-signals')
  })
})
