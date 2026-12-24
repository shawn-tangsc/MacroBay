import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readHallLines, resetHallStreamLanguageForTests, setHallStreamLanguage } from '@platform/agent-hall'
import { workLogText } from '@platform/i18n/workLogText'
import type { JobRuntime } from '@platform/jobs'
import { createCapabilityQueryDispatch, registerCapabilityQuerySignalProducer, resetCapabilityQuerySignalProducersForTests } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { planSignalScan } from '@platform/ai/analysis-run/run/signalScan'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import {
  buildPositioningTriggerNotification,
  createPositioningSignalProducer,
  createPositioningSignalSchedule,
  createPositioningTriggerRunner,
  moduleSignalOf,
  positioningSignalRuleWindowBuckets,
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

  it('producer returns leading signals and a cross-tier signal only when tiers crossed, each wrapped with its rule window', async () => {
    const producer = createPositioningSignalProducer({
      reads: readsOf(), now: () => asOf, readPreviousTiers: async () => undefined
    })
    const first = await producer.query({ asOf })
    expect(first.length).toBeGreaterThan(0)
    for (const entry of first) {
      expect(entry.signal.moduleId).toBeTruthy()
      expect(entry.window).toBeDefined()
      expect(entry.window.unit).toBe('buckets')
      expect(entry.window.amount).toBe(positioningSignalRuleWindowBuckets(entry.signal.ruleId))
    }
    const crowd = first.find(entry => entry.signal.ruleId === 'crowd-buildup')!
    expect(crowd.window).toMatchObject({ unit: 'buckets', amount: 1, bucketMs: 4 * 60 * 60_000 })
    expect(first.some(entry => entry.signal.ruleId === 'new-long')).toBe(true)
    expect(first.some(entry => entry.signal.ruleId === 'positioning-reading-cross')).toBe(false)
    // 结算前预估比较本次预估与上次结算：窗口 2 个结算点（8h × 2）。
    expect(positioningSignalRuleWindowBuckets('funding-pre-settlement')).toBe(2)
    expect(positioningSignalRuleWindowBuckets('crowd-buildup')).toBe(1)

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
    const crossEntries = second.filter(entry => entry.signal.ruleId === 'positioning-reading-cross')
    expect(crossEntries.map(entry => entry.signal.asset)).toEqual(['btc'])
    expect(crossEntries[0]!.window).toMatchObject({ unit: 'buckets', amount: 1, bucketMs: 15 * 60_000 })
  })

  it('producer 输出经 queryModuleSignals 聚合后与 planSignalScan 兼容：每条有 signal.moduleId，不抛错、能分批', async () => {
    const producer = createPositioningSignalProducer({
      reads: readsOf(), now: () => asOf, readPreviousTiers: async () => undefined
    })
    registerCapabilityQuerySignalProducer('derivatives', producer)
    try {
      const dispatch = createCapabilityQueryDispatch(createCapabilityReadPortLookup([]))
      const entries = await dispatch.queryModuleSignals({ asOf }) as readonly Readonly<{
        signal: Readonly<{ moduleId: 'open-interest' | 'funding-rate'; ruleId: string; readiness: string; severity: string; triggerOwner: string }>
        window: unknown
      }>[]
      expect(entries.length).toBeGreaterThan(0)
      for (const entry of entries) {
        expect(entry.signal.moduleId).toBeTruthy()
        expect(['open-interest', 'funding-rate']).toContain(entry.signal.moduleId)
        expect(entry.window).toBeDefined()
      }
      const plan = planSignalScan(entries, {
        moduleBoards: { 'open-interest': 'perpetualPosition', 'funding-rate': 'perpetualPosition' },
        maxMembers: 8
      })
      expect(plan.scanned).toBe(entries.length)
      expect(plan.eligible).toBe(entries.length)
      expect(plan.batches.length).toBeGreaterThan(0)
      expect(plan.batches.map(batch => batch.moduleId).sort()).toEqual(['funding-rate', 'open-interest'].filter(moduleId =>
        entries.some(entry => entry.signal.moduleId === moduleId)))
    } finally {
      resetCapabilityQuerySignalProducersForTests()
    }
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

beforeEach(() => {
  setHallStreamLanguage('zh-CN')
})

afterEach(() => {
  resetHallStreamLanguageForTests()
})

describe('positioning trigger runner', () => {
  it('触发命中与日常读数都不写工作记录、只进 zsh 流水（routine、actorKey、对象含触发名）', async () => {
    const records: PositioningWorkRecord[] = []
    const submit = vi.fn(async () => ({ state: 'accepted' } as never))
    const writePreviousTiers = vi.fn(async () => undefined)
    const runner = createPositioningTriggerRunner({
      reads: readsOf(), now: () => asOf, submit,
      writeRecord: record => { records.push(record) },
      readPreviousTiers: async () => undefined,
      writePreviousTiers
    })
    const before = readHallLines().length
    const result = await runner.run()
    expect(result.hits).toBe(2)
    expect(result.records).toBe(0)
    expect(submit).toHaveBeenCalledTimes(2)
    // 规则触发与日常读数都不是工作记录/任务卡。
    expect(records).toHaveLength(0)
    // 都进 zsh 例行流水：两次命中 + 两个资产日常读数各一行，routine 灰、actorKey 对。
    const lines = readHallLines().slice(before)
    expect(lines).toHaveLength(4)
    expect(lines.every(line => line.routine === true)).toBe(true)
    expect(lines.every(line => line.actorKey === 'zodiac-dog')).toBe(true)
    const dailyLines = lines.filter(line => line.text.includes('日常读数'))
    const triggerLines = lines.filter(line => !line.text.includes('日常读数'))
    expect(dailyLines).toHaveLength(2)
    expect(dailyLines.map(line => line.text)).toEqual(expect.arrayContaining([
      expect.stringContaining('BTC 永续 · 日常读数'),
      expect.stringContaining('ETH 永续 · 日常读数')
    ]))
    expect(triggerLines).toHaveLength(2)
    expect(triggerLines.every(line => line.text.includes('BTC 永续 · '))).toBe(true)
    expect(triggerLines.some(line => line.text.includes('多头拥挤'))).toBe(true)
    expect(lines.every(line => line.text.includes(workLogText['zh-CN'].status.succeeded))).toBe(true)
    expect(writePreviousTiers).toHaveBeenCalledTimes(1)
  })

  it('结算点完整版：日常读数流水写「结算点完整版」对象（中英都按语言取）', async () => {
    const settlementAsOf = '2026-12-24T08:05:00.000Z'
    const settlementFacts = [...facts, fact('funding-next-settlement-at', 'BTC', '2026-12-24T16:00:00.000Z', 'UTC')]
    const runner = createPositioningTriggerRunner({
      reads: readsOf({ buildFacts: async () => settlementFacts }),
      now: () => settlementAsOf,
      writeRecord: () => undefined,
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined
    })
    const beforeZh = readHallLines().length
    await runner.run()
    const chinese = readHallLines().slice(beforeZh)
    expect(chinese.some(line => line.text.includes('BTC 永续 · 日常读数（结算点完整版）'))).toBe(true)

    const beforeEn = readHallLines().length
    setHallStreamLanguage('en-US')
    await runner.run()
    const english = readHallLines().slice(beforeEn)
    expect(english.some(line => line.text.includes('BTC perpetual · Daily reading (settlement full version)'))).toBe(true)
    expect(english.every(line => !/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/u.test(line.text))).toBe(true)
    expect(english.every(line => line.text.includes(workLogText['en-US'].status.succeeded))).toBe(true)
  })

  it('读取失败只进 zsh 流水（带失败原因），不写工作记录、不发通知', async () => {
    const records: PositioningWorkRecord[] = []
    const submit = vi.fn(async () => ({ state: 'accepted' } as never))
    const runner = createPositioningTriggerRunner({
      reads: { get buildFacts(): never { throw new Error('read-boom') } } as never,
      now: () => asOf, submit,
      writeRecord: record => { records.push(record) },
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined
    })
    const before = readHallLines().length
    const result = await runner.run()
    expect(result.hits).toBe(0)
    expect(result.records).toBe(0)
    expect(submit).not.toHaveBeenCalled()
    expect(records).toHaveLength(0)
    const lines = readHallLines().slice(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ routine: true, actorKey: 'zodiac-dog' })
    expect(lines[0]!.text).toContain('日常读数 · 读取失败')
    expect(lines[0]!.text).toContain(workLogText['zh-CN'].status.failed)
    expect(lines[0]!.text).toContain('read-boom')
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
    const before = readHallLines().length
    const result = await runner.run()
    expect(result.records).toBe(0)
    expect(result.notified).toBe(0)
    expect(records).toHaveLength(0)
    expect(readHallLines().slice(before)).toHaveLength(4)
  })

  it('结算点窗口内请求一份定期快评（一结算点一次）；窗口外或无 nextFundingTime 不请求', async () => {
    const settlementAsOf = '2026-12-24T00:10:00.000Z'
    const settlementFacts = [
      ...facts,
      fact('funding-next-settlement-at', 'BTC', '2026-12-24T08:00:00.000Z', 'UTC'),
      fact('funding-next-settlement-at', 'ETH', '2026-12-24T08:00:00.000Z', 'UTC')
    ]
    const requestSettlementAnalysis = vi.fn(async () => 'queued' as const)
    const runner = createPositioningTriggerRunner({
      reads: readsOf({ buildFacts: async () => settlementFacts }),
      now: () => settlementAsOf,
      writeRecord: () => undefined,
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined,
      requestSettlementAnalysis
    })
    await runner.run()
    expect(requestSettlementAnalysis).toHaveBeenCalledTimes(1)
    expect(requestSettlementAnalysis).toHaveBeenCalledWith('2026-12-24T00:00:00.000Z')

    // 同一份读数在 01:15（结算后 75 分钟）不再触发：错过不补跑旧结算点。
    const late = vi.fn(async () => 'queued' as const)
    const lateRunner = createPositioningTriggerRunner({
      reads: readsOf({ buildFacts: async () => settlementFacts }),
      now: () => asOf,
      writeRecord: () => undefined,
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined,
      requestSettlementAnalysis: late
    })
    await lateRunner.run()
    expect(late).not.toHaveBeenCalled()
  })

  it('结算点这一轮没有任何事件命中，也请求一份定期快评（不是沉默）', async () => {
    const settlementAsOf = '2026-12-24T00:10:00.000Z'
    const quietFacts = [
      fact('funding-next-settlement-at', 'BTC', '2026-12-24T08:00:00.000Z', 'UTC'),
      fact('funding-next-settlement-at', 'ETH', '2026-12-24T08:00:00.000Z', 'UTC')
    ]
    const requestSettlementAnalysis = vi.fn(async () => 'queued' as const)
    const runner = createPositioningTriggerRunner({
      reads: readsOf({
        buildFacts: async () => quietFacts,
        readPrice4hPct: async () => ({}),
        readOpenInterestChange15mPct: async () => ({}),
        readRatios: async () => ({})
      }),
      now: () => settlementAsOf,
      writeRecord: () => undefined,
      readPreviousTiers: async () => undefined,
      writePreviousTiers: async () => undefined,
      requestSettlementAnalysis
    })
    const result = await runner.run()
    expect(result.hits).toBe(0)
    expect(requestSettlementAnalysis).toHaveBeenCalledTimes(1)
    expect(requestSettlementAnalysis).toHaveBeenCalledWith('2026-12-24T00:00:00.000Z')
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
