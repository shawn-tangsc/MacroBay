import { describe, expect, it } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run'

import type { StrategyCallCall, StrategyCallDraft } from '../analysis/strategyCallShape'
import { deriveDailyStrategyRevision } from './dailyStrategyDerivation'

const AS_OF = '2026-12-26T00:00:00.000Z'
let seq = 0
function fact(subject: string, metric: string, value: number | string, domain: string): AgentFact {
  seq += 1
  return {
    factId: `f${seq}`, domain, subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: null
  }
}

function snapshotOf(facts: readonly AgentFact[], missingDomains: readonly string[] = []): EvidenceSnapshot {
  return {
    id: 'snap-1', schemaVersion: 1, eventGroupId: 'grp-1', asOf: AS_OF, dataCutoff: AS_OF,
    snapshotHash: 'hash-1', profileId: 'market-analysis', facts, missingDomains,
    caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: AS_OF, policyVersion: 'v1'
  } as unknown as EvidenceSnapshot
}

function baseFacts(options: Readonly<{ withSigma?: boolean; withHistory?: boolean }> = {}): AgentFact[] {
  seq = 0
  const facts: AgentFact[] = [
    fact('BTC', 'start-price', 90000, 'cross-asset'),
    fact('ETH', 'start-price', 3000, 'cross-asset'),
    fact('US10Y', 'us-10y-yield', 4.25, 'macro'),
    fact('BTC', 'funding-rate-percent', 0.01, 'funding'),
    fact('BTC', 'etf-net-flow-usd', 1e8, 'capital'),
    fact('BTC', 'fear-greed-index', 55, 'sentiment'),
    fact('US', 'scheduled-at', AS_OF, 'macro')
  ]
  if (options.withHistory !== false) {
    facts.push(
      fact('BTC', '24h-high', 93000, 'cross-asset'), fact('BTC', '24h-low', 88000, 'cross-asset'),
      fact('BTC', '7d-high', 95000, 'cross-asset'), fact('BTC', '7d-low', 85000, 'cross-asset'),
      fact('ETH', '24h-high', 3100, 'cross-asset'), fact('ETH', '24h-low', 2900, 'cross-asset'),
      fact('ETH', '7d-high', 3200, 'cross-asset'), fact('ETH', '7d-low', 2800, 'cross-asset')
    )
  }
  if (options.withSigma !== false) {
    facts.push(
      fact('BTC', 'sigma20d', 0.024, 'cross-asset'), fact('BTC', 'sigma20d-sample-count', 21, 'cross-asset'),
      fact('BTC', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('BTC', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
      fact('BTC', 'sigma20d-resolution', '1h', 'cross-asset'),
      fact('ETH', 'sigma20d', 0.03, 'cross-asset'), fact('ETH', 'sigma20d-sample-count', 21, 'cross-asset'),
      fact('ETH', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('ETH', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
      fact('ETH', 'sigma20d-resolution', '1h', 'cross-asset')
    )
  }
  facts.push(
    fact('BTC', 'previous-call-state', 'available', 'cross-asset'),
    fact('ETH', 'previous-call-state', 'none', 'cross-asset')
  )
  return facts
}

function callOf(instrument: 'btc' | 'eth', overrides: Partial<StrategyCallCall> = {}): StrategyCallCall {
  return {
    instrument,
    direction24h: 'bullish', allocation24h: 'normal',
    direction7d: 'bullish', direction30d: 'bullish',
    impactOnInstrument: '影响这一只',
    why: { text: '为什么这么看', readingRefs: [] },
    counterEvidence: { text: '最强反证', readingRefs: [] },
    weighBack: '为什么仍然这么看',
    flipConditions: [{ text: '反过来会怎样', toDirection: 'bearish', readingRefs: [] }],
    changeSinceLast: { verdict: 'maintain', changed: [], why: '维持', readingRefs: [] },
    invalidation24h: [{
      kind: 'price', instrument, confirmation: '1h-close', comparator: 'above',
      levelRef: '24h-high', windowEnd: '2026-12-27T00:00:00.000Z'
    }],
    watchpoints: [
      { horizon: '24h', text: '24h 盯' }, { horizon: '7d', text: '7d 盯' }, { horizon: '30d', text: '30d 盯' }
    ],
    ...overrides
  }
}

const strategyCall = (btc: Partial<StrategyCallCall> = {}, eth: Partial<StrategyCallCall> = {}): StrategyCallDraft => ({
  schemaVersion: 1,
  transmission: { links: [{ text: '环1', readingRefs: [] }, { text: '环2', readingRefs: [] }], dominantDriver: { text: '主导', readingRefs: [] } },
  calls: [callOf('btc', btc), callOf('eth', eth)]
})

const run = { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' }
const NOW = '2026-12-26T00:01:30.000Z'

describe('08:00 新档发布派生：strategyCall + 冻结快照 → RecordRevision', () => {
  it('冻结代码算的字段：recordId/版本时刻/起点价/σ/中性带/关键位/失效解析/三周期到期', () => {
    const { revision, recordId } = deriveDailyStrategyRevision({
      run, strategyCall: strategyCall(), snapshot: snapshotOf(baseFacts()), now: NOW, timeZone: 'Asia/Shanghai', version: 1
    })
    expect(recordId).toBe('zodiac-rooster:open08:2026-12-26')
    expect(revision).toMatchObject({
      recordId, slotKey: recordId, version: 1, publishedAt: NOW,
      scheduledFor: '2026-12-26T00:00:00.000Z', dataCutoff: AS_OF, runId: 'run-1',
      snapshot: { id: 'snap-1', sha256: 'hash-1' }
    })
    const btc = revision.instruments[0]!
    expect(btc.instrument).toBe('btc')
    expect(btc.priceBasis).toEqual({ sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' })
    expect(btc.startPrice).toBe(90000)
    expect(btc.sigma20d).toMatchObject({ value: 0.024, sampleCount: 21, method: 'utc-day-close-returns-20d-v1', resolution: '1h' })
    expect(btc.neutralReturnBand).toEqual({ upper: 0.012, lower: -0.012 })
    expect(btc.keyLevels.above?.price).toBe(93000)
    expect(btc.keyLevels.above?.basis).toBe('24h-high')
    expect(btc.keyLevels.below?.price).toBe(88000)
    const main = btc.horizons.find((h) => h.horizon === '24h')!
    expect(main.expiresAt).toBe('2026-12-27T00:01:30.000Z')
    expect(main.invalidation[0]?.resolvedLevel).toBe(93000)
    expect(main.invalidation[0]?.condition).toMatchObject({ confirmation: '1h-close', comparator: 'above' })
    expect(btc.horizons.find((h) => h.horizon === '7d')?.expiresAt).toBe('2027-01-02T00:01:30.000Z')
    expect(btc.horizons.find((h) => h.horizon === '30d')?.expiresAt).toBe('2027-01-25T00:01:30.000Z')
    expect(btc.horizons.find((h) => h.horizon === '7d')?.allocation).toBeNull()
    expect(btc.changeSinceLast).toMatchObject({ state: 'present', verdict: 'maintain', why: '维持' })
    expect(revision.instruments[1]!.changeSinceLast).toEqual({ state: 'first' })
  })

  it('置信档按产品规则：支持域≥3、缺0、三周期一致、net≥2 → 高；反对≥支持 → 低', () => {
    const facts = baseFacts()
    const refMap = buildAnalysisReferenceMap({ facts, evidenceRefs: [] })
    const handles = ['cross-asset', 'macro', 'funding'].map((domain) => {
      const picked = facts.find((f) => f.domain === domain)
      return refMap.factHandleById.get(picked!.factId)!
    })
    const high = deriveDailyStrategyRevision({
      run, now: NOW, timeZone: 'Asia/Shanghai', version: 1, snapshot: snapshotOf(facts),
      strategyCall: strategyCall({ why: { text: '看', readingRefs: handles } })
    }).revision
    expect(high.instruments[0]!.confidence).toBe('high')
    expect(high.instruments[0]!.confidenceReasons[0]?.code).toBe('aligned-and-complete')

    const low = deriveDailyStrategyRevision({
      run, now: NOW, timeZone: 'Asia/Shanghai', version: 1, snapshot: snapshotOf(facts),
      strategyCall: strategyCall({
        why: { text: '看', readingRefs: handles.slice(0, 1) },
        counterEvidence: { text: '反', readingRefs: handles }
      })
    }).revision
    expect(low.instruments[0]!.confidence).toBe('low')
    expect(low.instruments[0]!.confidenceReasons.map((r) => r.code)).toContain('few-support')
  })

  it('缺 σ / 缺历史高低 → 该只三周期 code no-call + 原因码；σ 缺失不写 0', () => {
    const { revision } = deriveDailyStrategyRevision({
      run, now: NOW, timeZone: 'Asia/Shanghai', version: 1,
      snapshot: snapshotOf(baseFacts({ withSigma: false })),
      strategyCall: strategyCall({}, {})
    })
    const btc = revision.instruments[0]!
    expect(btc.sigma20d.value).toBeNull()
    expect(btc.sigma20d.missingReason).toBe('sigma-unavailable')
    expect(btc.neutralReturnBand).toBeNull()
    for (const horizon of btc.horizons) {
      expect(horizon.direction).toBe('no-call')
      expect(horizon.allocation).toBeNull()
      expect(horizon.noCallReason).toEqual({ by: 'code', codes: ['sigma-unavailable'] })
    }
    expect(btc.confidence).toBeNull()
    expect(btc.horizons[0]!.invalidation).toEqual([])
  })

  it('核心价格缺失：该只三周期 no-call、不给 startPrice（不补 0 价）；10:00 截止后自动档拒绝发布；手动刷新不受截止', () => {
    const missingPrice = baseFacts().filter((f) => !(f.subject === 'BTC' && f.metric === 'start-price'))
    const derived = deriveDailyStrategyRevision({
      run, strategyCall: strategyCall(), snapshot: snapshotOf(missingPrice), now: NOW, timeZone: 'Asia/Shanghai', version: 1
    })
    const missing = derived.revision.instruments.find((instrument) => instrument.instrument === 'btc')!
    expect('startPrice' in missing).toBe(false)
    expect(missing.horizons.map((horizon) => horizon.direction)).toEqual(['no-call', 'no-call', 'no-call'])
    expect(missing.horizons[0]!.noCallReason).toEqual({ by: 'code', codes: ['price-unavailable'] })
    expect(derived.revision.instruments.find((instrument) => instrument.instrument === 'eth')!.horizons[0]!.direction).toBe('bullish')

    expect(() => deriveDailyStrategyRevision({
      run, strategyCall: strategyCall(), snapshot: snapshotOf(baseFacts()),
      now: '2026-12-26T02:00:00.000Z', timeZone: 'Asia/Shanghai', version: 1
    })).toThrow('market-open-publish-after-cutoff')

    const manual = deriveDailyStrategyRevision({
      run: { ...run, triggerKey: 'manual.refresh' }, strategyCall: strategyCall(), snapshot: snapshotOf(baseFacts()),
      now: '2026-12-26T06:00:00.000Z', timeZone: 'Asia/Shanghai', version: 2
    })
    expect(manual.revision.manualRefresh).toBe(true)
    expect(manual.revision.version).toBe(2)
  })

  it('依据读数块：7 张卡 + 独立日程域；每项带 factRef/sourceId/sourceLabel；全部事实进来源索引', () => {
    const facts = baseFacts()
    const { readings } = deriveDailyStrategyRevision({
      run, strategyCall: strategyCall(), snapshot: snapshotOf(facts), now: NOW, timeZone: 'Asia/Shanghai', version: 1
    })
    expect(readings.domains.map((domain) => domain.domain)).toEqual([
      'rates', 'usd', 'gold', 'nasdaq', 'funding', 'capital', 'sentiment', 'calendar'
    ])
    const rates = readings.domains.find((domain) => domain.domain === 'rates')!
    expect(rates.state).toBe('available')
    expect(rates.items[0]).toMatchObject({
      metric: 'us-10y-yield', sourceId: 'source', sourceLabel: '来源', factRef: expect.any(String)
    })
    const calendar = readings.domains.find((domain) => domain.domain === 'calendar')!
    expect(calendar.items[0]).toMatchObject({ metric: 'scheduled-at', sourceId: 'source', sourceLabel: '来源' })
    // 日程是独立域，不混进其他读数卡；没有读到的美元/黄金/纳指仍固定存在并标 empty/missing，不消失。
    expect(rates.items.some((item) => item.metric === 'scheduled-at')).toBe(false)
    expect(readings.domains.find((domain) => domain.domain === 'usd')!.state).toBe('empty')
    expect(readings.domains.find((domain) => domain.domain === 'nasdaq')!.state).toBe('empty')

    // 不进依据卡的跨资产价格/关键位也有来源索引（readingRefs 能解析到）。
    const index = new Map((readings.facts ?? []).map((entry) => [entry.factRef, entry]))
    const startPrice = facts.find((entry) => entry.metric === 'start-price')!
    expect(index.get(startPrice.factId)).toMatchObject({
      group: 'cross-asset', metric: 'start-price', subject: 'BTC', owner: 'market-watch',
      sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF
    })
    expect(index.get(facts.find((entry) => entry.metric === 'us-10y-yield')!.factId)).toMatchObject({
      group: 'rates', metric: 'us-10y-yield', owner: 'macro-research'
    })
    expect(index.size).toBe(facts.length)
  })

  it('run timeline：冻结真实时刻（快照 frozenAt / startedAt / validatedAt=publishedAt / completedAt），不造 07:40–07:55', () => {
    const frozenAt = '2026-12-26T00:00:05.250Z'
    const snapshot = { ...snapshotOf(baseFacts()), createdAt: frozenAt }
    const { revision } = deriveDailyStrategyRevision({
      run: {
        id: 'run-t', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z',
        startedAt: '2026-12-26T00:00:05.500Z', completedAt: '2026-12-26T00:01:25.000Z'
      },
      strategyCall: strategyCall(), snapshot, now: NOW, timeZone: 'Asia/Shanghai', version: 1
    })
    expect(revision.timeline).toEqual({
      schemaVersion: 1,
      queuedAt: '2026-12-26T00:00:05.000Z',
      startedAt: '2026-12-26T00:00:05.500Z',
      snapshotFrozenAt: frozenAt,
      validatedAt: NOW,
      publishedAt: revision.publishedAt,
      completedAt: '2026-12-26T00:01:25.000Z'
    })
    expect(revision.timeline?.validatedAt).toBe(revision.publishedAt)
    expect(Date.parse(revision.timeline!.snapshotFrozenAt))
      .toBeLessThanOrEqual(Date.parse(revision.timeline!.startedAt!))
    expect(Date.parse(revision.timeline!.startedAt!))
      .toBeLessThanOrEqual(Date.parse(revision.timeline!.validatedAt))
    expect(Date.parse(revision.timeline!.validatedAt))
      .toBeLessThanOrEqual(Date.parse(revision.timeline!.publishedAt))
    expect(JSON.stringify(revision.timeline)).not.toMatch(/07:40|07:45|07:50|07:55|完成/u)

    const noStart = deriveDailyStrategyRevision({
      run: { ...run, startedAt: null }, strategyCall: strategyCall(),
      snapshot, now: NOW, timeZone: 'Asia/Shanghai', version: 1
    }).revision
    expect(noStart.timeline).toMatchObject({ startedAt: null, snapshotFrozenAt: frozenAt, validatedAt: NOW })
  })
})
