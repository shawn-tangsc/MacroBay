import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { StrategyCallCall, StrategyCallDraft } from '../analysis/strategyCallShape'
import { configureMarketOpenRuntime } from '../entry/configureMarketOpenRuntime'
import { marketOpenReadPorts } from '../public-query/marketOpenReadPorts'
import { publishDailyStrategyVerdict } from './publishDailyStrategy'
import { readRoosterRevision, readRoosterToday } from '../../../products/crypto/desktop/main/roosterReadModel'
import type { RoosterReadDeps } from '../../../products/crypto/desktop/main/roosterReadModelShapes'

const AS_OF = '2026-12-26T00:00:00.000Z'
const NOW = '2026-12-26T00:01:30.000Z'
const RECORD_ID = 'zodiac-rooster:open08:2026-12-26'
let seq = 0
function fact(subject: string, metric: string, value: number | string, domain: string): AgentFact {
  seq += 1
  return {
    factId: `f${seq}`, domain, subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: null
  }
}

function snapshotOf(): EvidenceSnapshot {
  seq = 0
  const facts: AgentFact[] = [
    fact('BTC', 'start-price', 90000, 'cross-asset'), fact('ETH', 'start-price', 3000, 'cross-asset'),
    fact('BTC', '24h-high', 93000, 'cross-asset'), fact('BTC', '24h-low', 88000, 'cross-asset'),
    fact('BTC', '7d-high', 95000, 'cross-asset'), fact('BTC', '7d-low', 85000, 'cross-asset'),
    fact('ETH', '24h-high', 3100, 'cross-asset'), fact('ETH', '24h-low', 2900, 'cross-asset'),
    fact('ETH', '7d-high', 3200, 'cross-asset'), fact('ETH', '7d-low', 2800, 'cross-asset'),
    fact('BTC', 'sigma20d', 0.024, 'cross-asset'), fact('BTC', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('BTC', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('BTC', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('BTC', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('ETH', 'sigma20d', 0.03, 'cross-asset'), fact('ETH', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('ETH', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('ETH', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('ETH', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('US10Y', 'us-10y-yield', 4.25, 'macro'),
    fact('BTC', 'previous-call-state', 'available', 'cross-asset'),
    fact('ETH', 'previous-call-state', 'none', 'cross-asset')
  ]
  return {
    id: 'snap-1', schemaVersion: 1, eventGroupId: 'grp-1', asOf: AS_OF, dataCutoff: AS_OF,
    snapshotHash: 'hash-1', profileId: 'market-analysis', facts, missingDomains: [],
    caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: AS_OF, policyVersion: 'v1'
  } as unknown as EvidenceSnapshot
}

function callOf(instrument: 'btc' | 'eth'): StrategyCallCall {
  return {
    instrument,
    direction24h: instrument === 'btc' ? 'bullish' : 'range', allocation24h: 'normal',
    direction7d: instrument === 'btc' ? 'bullish' : 'range', direction30d: instrument === 'btc' ? 'bullish' : 'range',
    impactOnInstrument: '影响这一只',
    why: { text: instrument === 'btc' ? '利率走低与资金面支持' : '自身没有独立驱动', readingRefs: [] },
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
    ]
  }
}

const strategyOutput = {
  strategyCall: {
    schemaVersion: 1,
    transmission: {
      links: [{ text: '利率下行 → 美元走弱', readingRefs: [] }, { text: '美元走弱 → 风险资产', readingRefs: [] }],
      dominantDriver: { text: '美元与实际利率', readingRefs: [] }
    },
    calls: [callOf('btc'), callOf('eth')]
  } satisfies StrategyCallDraft
}

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); dispose = undefined })

function setup(timeZone = 'Asia/Shanghai', now = NOW) {
  const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-publish-'))
  const handle = configureMarketOpenRuntime({
    now: () => now,
    readPorts: { get: (id: string) => (id === 'market-open' ? marketOpenReadPorts : undefined) } as never,
    dataDir,
    getTimeZone: () => timeZone,
    analysisRepository: { listRuns: () => [] }
  })
  dispose = handle?.dispose
  return dataDir
}

const readDeps = (now = NOW): RoosterReadDeps => ({
  readPorts: { get: (id) => (id === 'market-open' ? marketOpenReadPorts : undefined) as never },
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN',
  now: () => now
})

describe('酉鸡 08:00 发布路径（快照 → strategyCall → RecordRevision → 页面读模型）', () => {
  it('发布 v1 后可读：读口、槽位状态、殿开发读模型 today/revision 都拿到真实记录', async () => {
    setup()
    const published = publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(published).toMatchObject({ recordId: RECORD_ID, version: 1 })
    expect(published.revision.manualRefresh).toBeUndefined()

    // 读口三态
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: RECORD_ID })).toMatchObject({
      state: 'available', record: { latestPublishedVersion: 1, versions: [{ version: 1, manualRefresh: false }] }
    })
    const revision = await marketOpenReadPorts.queryMarketOpenRevision({ recordId: RECORD_ID, version: 1 })
    expect(revision).toMatchObject({ state: 'available', revision: { recordId: RECORD_ID, version: 1 } })
    expect((await marketOpenReadPorts.queryMarketOpenReadings({ recordId: RECORD_ID, version: 1 })).state).toBe('available')
    expect((await marketOpenReadPorts.queryMarketOpenChartSeries({ recordId: RECORD_ID, version: 1 })).state).toBe('available')

    // 槽位状态：该档已发布
    const slots = await marketOpenReadPorts.queryMarketOpenSlotStatus({
      from: '2026-12-25T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z'
    })
    expect(slots).toMatchObject({ state: 'available' })
    if (slots.state === 'available') {
      expect(slots.slots).toContainEqual(expect.objectContaining({
        scheduledFor: '2026-12-26T00:00:00.000Z', state: 'published', recordId: RECORD_ID, latestVersion: 1
      }))
    }

    // 殿开发的产品读模型：今天 = published；完整分析 = 真实定调与 1h-close 失效句
    const today = await readRoosterToday(readDeps())
    expect(today).toEqual({ state: 'published', recordId: RECORD_ID, latestVersion: 1, generating: false })
    const view = await readRoosterRevision(readDeps(), { recordId: RECORD_ID, version: 1 })
    expect(view).not.toBeNull()
    const btc = view!.calls.find((call) => call.instrument === 'btc')!
    expect(btc).toMatchObject({
      symbol: 'BTCUSDT', startPrice: 90000, direction24h: 'bullish', allocation24h: 'normal',
      status: 'pending-review', why: '利率走低与资金面支持', confidence: expect.any(String)
    })
    expect(btc.invalidation.map((entry) => entry.sentence)).toContain('1 小时收在 93,000 以上就不算数')
    expect(view!.mainline.state).toBe('available')
    expect(view!.readings.state).toBe('available')
    expect(view!.charts.state).toBe('available')
    expect(view!.canRefresh).toBe(true)
  })

  it('手动刷新另起 version 并标 manualRefresh；上一版按同记录上一版查', async () => {
    setup()
    publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(await marketOpenReadPorts.queryMarketOpenPreviousForNewRevision({ recordId: RECORD_ID }))
      .toMatchObject({ state: 'available', revision: { version: 1 } })

    const manual = publishDailyStrategyVerdict({
      run: { id: 'run-2', triggerKey: 'manual.refresh', queuedAt: '2026-12-26T04:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: '2026-12-26T04:01:00.000Z', timeZone: 'Asia/Shanghai'
    })
    expect(manual.version).toBe(2)
    expect(manual.revision.manualRefresh).toBe(true)
    expect(manual.revision.scheduledFor).toBe('2026-12-26T00:00:00.000Z')
    expect(manual.revision.publishedAt).toBe('2026-12-26T04:01:00.000Z')
    expect(await marketOpenReadPorts.queryMarketOpenPreviousRevision({ recordId: RECORD_ID, version: 2 }))
      .toMatchObject({ state: 'available', revision: { version: 1 } })
    const today = await readRoosterToday(readDeps('2026-12-26T04:10:00.000Z'))
    expect(today).toMatchObject({ state: 'published', recordId: RECORD_ID, latestVersion: 2 })
  })

  it('槽位状态区分还没出/进行中/没出来（失败用运行行的失败码）', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-slot-'))
    let runs: Array<{ triggerKey: string; status: string; queuedAt: string; failureCode?: string | null }> = []
    const handle = configureMarketOpenRuntime({
      now: () => '2026-12-26T00:30:00.000Z',
      readPorts: { get: () => undefined } as never,
      dataDir, getTimeZone: () => 'Asia/Shanghai',
      analysisRepository: { listRuns: () => runs }
    })
    try {
      const slotAt = (from = '2026-12-26T00:00:00.000Z', to = '2026-12-26T00:01:00.000Z') =>
        marketOpenReadPorts.queryMarketOpenSlotStatus({ from, to })
      // 08:30 本地：还没有任何运行 → 还没出（not-due/retrying 都不是 failed）
      const before = await slotAt()
      expect(before).toMatchObject({ state: 'available', slots: [expect.objectContaining({ state: 'retrying' })] })

      runs = [{ triggerKey: 'schedule.daily.open', status: 'running', queuedAt: '2026-12-26T00:00:10.000Z' }]
      expect(await slotAt()).toMatchObject({ state: 'available', slots: [expect.objectContaining({ state: 'running' })] })

      runs = [{ triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:00:10.000Z', failureCode: 'provider-error' }]
      expect(await slotAt()).toMatchObject({
        state: 'available',
        slots: [expect.objectContaining({ state: 'retrying', retry: expect.objectContaining({ attempt: 1 }) })]
      })

      runs = [
        { triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:00:10.000Z', failureCode: 'provider-error' },
        { triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:05:10.000Z', failureCode: 'provider-error' },
        { triggerKey: 'schedule.daily.open', status: 'invalid-output', queuedAt: '2026-12-26T00:15:10.000Z', failureCode: 'invalid-output-schema' }
      ]
      expect(await slotAt()).toMatchObject({
        state: 'available',
        slots: [expect.objectContaining({ state: 'failed', failureCode: 'invalid-output-schema' })]
      })
    } finally { handle?.dispose() }
  })
})
