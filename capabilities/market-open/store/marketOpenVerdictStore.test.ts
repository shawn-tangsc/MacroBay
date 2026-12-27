import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import {
  createMarketOpenVerdictStore,
  marketOpenVerdictStorePolicy,
  type MarketOpenVerdictStore
} from './marketOpenVerdictStore'
import type { RecordRevision, ReadingsBlock, ChartSeriesBlock } from '../contracts/verdictRecord'

const dir = mkdtempSync(join(tmpdir(), 'mb-market-open-store-'))
let store: MarketOpenVerdictStore | undefined
afterEach(() => { store?.close(); store = undefined })

function revision(recordId: string, version: number, overrides: Partial<RecordRevision> = {}): RecordRevision {
  return {
    recordId,
    slotKey: recordId,
    version,
    publishedAt: `2026-12-26T00:${String(version).padStart(2, '0')}:00.000Z`,
    scheduledFor: '2026-12-26T00:00:00.000Z',
    dataCutoff: '2026-12-25T23:55:00.000Z',
    runId: `run-${version}`,
    snapshot: { id: `snap-${version}`, sha256: `hash-${version}` },
    instruments: [{
      instrument: 'btc',
      priceBasis: { sourceId: 'binance-spot', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' },
      startPrice: 90000,
      sigma20d: { value: 0.02, sampleCount: 20, method: 'utc-day-close-returns-20d-v1', fromDay: '2026-11-26', toDay: '2026-12-25', resolution: '1h' },
      neutralReturnBand: { upper: 0.01, lower: -0.01 },
      keyLevels: { above: null, below: null },
      confidence: 'medium',
      confidenceReasons: [],
      horizons: [{
        horizon: '24h', direction: 'bullish', noCallReason: null, allocation: 'normal',
        expiresAt: '2026-12-27T00:01:00.000Z',
        invalidation: [],
        watchpoints: []
      }],
      why: { text: '因为 A', readingRefs: ['f1'] }
    }],
    ...overrides
  }
}

describe('market-open 判断记录 store', () => {
  it('版本只追加：重复写同版本不覆盖，下一版号递增，读回原文不变', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict.sqlite'))
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    expect(store.nextVersionOf(recordId)).toBe(1)
    expect(store.appendRevision(revision(recordId, 1))).toBe('inserted')
    expect(store.nextVersionOf(recordId)).toBe(2)
    expect(store.appendRevision(revision(recordId, 2))).toBe('inserted')
    expect(store.nextVersionOf(recordId)).toBe(3)

    // 同版本重复写：不改原文。
    expect(store.appendRevision(revision(recordId, 1, { runId: 'run-tampered' }))).toBe('existing')
    expect(store.readRevision(recordId, 1)?.runId).toBe('run-1')
    expect(store.latestRevisionOf(recordId)?.version).toBe(2)
    expect(store.versionsOf(recordId).map((entry) => entry.version)).toEqual([1, 2])
    expect(store.listRevisions({ recordId })?.map((entry) => entry.version)).toEqual([1, 2])
  })

  it('形状不合的记录判 unavailable，不落库', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict-invalid.sqlite'))
    const bad = { ...revision('r', 1), publishedAt: 'not-a-timestamp' } as unknown as RecordRevision
    expect(store.appendRevision(bad)).toBe('unavailable')
    expect(store.readRevision('r', 1)).toBeUndefined()
  })

  it('冻结读数块 / 图表块按版本不可改写（重复写同版本不覆盖）', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict-blocks.sqlite'))
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    store.appendRevision(revision(recordId, 1))
    const readings: ReadingsBlock = {
      schemaVersion: 1, asOf: '2026-12-25T23:55:00.000Z',
      domains: [{ domain: 'cross-asset', state: 'available', items: [{ metric: 'price', subject: 'BTC', value: 90000, unit: 'USD', observedAt: '2026-12-25T23:50:00.000Z' }] }]
    }
    const charts: ChartSeriesBlock = {
      schemaVersion: 1, asOf: '2026-12-25T23:55:00.000Z',
      series: [{ key: 'btc-24h', state: 'available', points: [{ at: '2026-12-25T00:00:00.000Z', value: 90000 }] }]
    }
    expect(store.appendReadingsBlock(recordId, 1, readings)).toBe('inserted')
    expect(store.appendReadingsBlock(recordId, 1, { ...readings, asOf: '2026-12-26T00:00:00.000Z' })).toBe('existing')
    expect(store.appendChartSeriesBlock(recordId, 1, charts)).toBe('inserted')
    expect(store.readReadingsBlock(recordId, 1)?.asOf).toBe(readings.asOf)
    expect(store.readChartSeriesBlock(recordId, 1)?.series[0]?.key).toBe('btc-24h')
  })

  it('失效事件同一判断至多一条（唯一约束），求值行最新覆盖且可清', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict-events.sqlite'))
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    const event = {
      recordId, version: 1, instrument: 'btc' as const, horizon: '24h' as const, conditionIndex: 0,
      triggeredAt: '2026-12-26T20:00:10.000Z', confirmation: '1h-close' as const, closeAt: '2026-12-26T20:00:00.000Z',
      observedAt: '2026-12-26T20:00:00.000Z', observedValue: 93000, sourceId: 'binance-spot'
    }
    expect(store.appendInvalidationEvent(event)).toBe('inserted')
    expect(store.appendInvalidationEvent({ ...event, conditionIndex: 1 })).toBe('existing')
    expect(store.listInvalidationEvents(recordId, 1)).toHaveLength(1)

    store.recordInvalidationCheck({
      recordId, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      state: 'not-met', reasonCode: 'close-not-yet', checkedAt: '2026-12-26T08:30:00.000Z'
    })
    store.recordInvalidationCheck({
      recordId, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      state: 'met', checkedAt: '2026-12-26T20:00:10.000Z'
    })
    expect(store.listInvalidationChecks(recordId, 1).map((check) => check.state)).toEqual(['met'])
    store.clearInvalidationChecks(recordId, 1)
    expect(store.listInvalidationChecks(recordId, 1)).toEqual([])
  })

  it('盘中异动按 dedupeKey 去重；复判可更新状态并挂上异动 id', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict-intraday.sqlite'))
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    const anomaly = {
      anomalyId: 'a1', recordId, version: 1, ruleId: 'R2', ruleVersion: 'v1', asset: 'btc' as const,
      triggerKey: '1h:2026-12-26T13:00:00.000Z', dedupeKey: 'd-1', createdAt: '2026-12-26T13:00:05.000Z',
      closeAt: '2026-12-26T13:00:00.000Z', observedValue: 93000, threshold: '>=92000'
    }
    expect(store.appendIntradayAnomaly(anomaly)).toBe('inserted')
    expect(store.appendIntradayAnomaly({ ...anomaly, anomalyId: 'a2' })).toBe('existing')
    expect(store.listIntradayAnomalies(recordId, 1)).toHaveLength(1)

    const review = {
      reviewId: 'rv1', anomalyIds: ['a1'], recordId, version: 1,
      triggerKey: '1h:2026-12-26T13:00:00.000Z', assetScope: 'btc' as const,
      analysisRunId: null, status: 'pending' as const, createdAt: '2026-12-26T13:00:06.000Z'
    }
    expect(store.appendIntradayReview(review)).toBe('inserted')
    expect(store.appendIntradayReview({ ...review, reviewId: 'rv2' })).toBe('existing')
    expect(store.updateIntradayReview('rv1', { status: 'failed', failureCode: 'shape-invalid', completedAt: '2026-12-26T13:05:00.000Z' })).toBe('updated')
    expect(store.listIntradayReviews(recordId, 1)[0]).toMatchObject({ reviewId: 'rv1', status: 'failed', failureCode: 'shape-invalid' })
    store.attachAnomaliesToReview(['a1'], 'rv1')
    expect(store.listIntradayAnomalies(recordId, 1)[0]?.reviewId).toBe('rv1')
  })

  it('盘中检查状态：按 {recordId, version} 覆盖最新；没写过是 missing，读坏是 unreadable', () => {
    const file = join(dir, 'verdict-watch-status.sqlite')
    store = createMarketOpenVerdictStore(file)
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    expect(store.readIntradayWatchStatusOutcome(recordId, 1)).toEqual({ state: 'missing' })
    expect(store.saveIntradayWatchStatus({
      recordId, version: 1, checkedAt: '2026-12-26T01:00:00.000Z', uncheckedCategories: ['news']
    })).toBe('inserted')
    expect(store.saveIntradayWatchStatus({
      recordId, version: 1, checkedAt: '2026-12-26T02:00:00.000Z', uncheckedCategories: ['positioning', 'news']
    })).toBe('inserted')
    expect(store.readIntradayWatchStatusOutcome(recordId, 1)).toEqual({
      state: 'available',
      status: { recordId, version: 1, checkedAt: '2026-12-26T02:00:00.000Z', uncheckedCategories: ['positioning', 'news'] }
    })
    expect(store.saveIntradayWatchStatus({
      recordId, version: 1, checkedAt: 'not-a-time', uncheckedCategories: ['news']
    })).toBe('unavailable')
    // 写坏行后读口必须区分「读不到」，不能当 missing。
    const raw = openSqliteDatabase(file)
    raw.exec("update market_open_intraday_watch_status set payload_json = '{broken'")
    raw.close()
    expect(store.readIntradayWatchStatusOutcome(recordId, 1)).toEqual({ state: 'unreadable' })
  })

  it('存储版本策略是 2，迁移幂等', () => {
    expect(marketOpenVerdictStorePolicy.schemaVersion).toBe(2)
    const file = join(dir, 'verdict-reopen.sqlite')
    store = createMarketOpenVerdictStore(file)
    store.appendRevision(revision('r1', 1))
    store.close()
    store = createMarketOpenVerdictStore(file)
    expect(store.readRevision('r1', 1)?.version).toBe(1)
  })

  it('schema v1 旧库升级到 v2：旧版本写的行照常读回，新表可用，迁移不丢数据', () => {
    const file = join(dir, 'verdict-v1-upgrade.sqlite')
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    const legacy = revision(recordId, 1)
    const legacyBlock: ReadingsBlock = {
      schemaVersion: 1, asOf: '2026-12-25T23:55:00.000Z',
      domains: [{ domain: 'macro', state: 'available', items: [] }]
    }
    const raw = openSqliteDatabase(file)
    raw.exec(`
      create table market_open_revisions (
        record_id text not null, version integer not null, slot_key text not null,
        scheduled_for text not null, published_at text not null, data_cutoff text not null,
        payload_json text not null, primary key (record_id, version)
      );
      create table market_open_revision_blocks (
        record_id text not null, version integer not null, kind text not null, payload_json text not null,
        primary key (record_id, version, kind)
      );
      create table market_open_invalidation_events (
        record_id text not null, version integer not null, instrument text not null, horizon text not null,
        condition_index integer not null, payload_json text not null,
        primary key (record_id, version, instrument, horizon, condition_index)
      );
      create table market_open_invalidation_checks (
        record_id text not null, version integer not null, instrument text not null, horizon text not null,
        condition_index integer not null, checked_at text not null, payload_json text not null,
        primary key (record_id, version, instrument, horizon, condition_index)
      );
      create table market_open_intraday_anomalies (
        anomaly_id text not null primary key, record_id text not null, version integer not null,
        rule_id text not null, rule_version text not null, asset text not null, trigger_key text not null,
        dedupe_key text not null unique, created_at text not null, review_id text, payload_json text not null
      );
      create table market_open_intraday_reviews (
        review_id text not null primary key, record_id text not null, version integer not null,
        trigger_key text not null, asset_scope text not null, created_at text not null, payload_json text not null
      );
    `)
    raw.prepare(
      `insert into market_open_revisions
       (record_id, version, slot_key, scheduled_for, published_at, data_cutoff, payload_json)
       values (?, ?, ?, ?, ?, ?, ?)`
    ).run(recordId, 1, legacy.slotKey, legacy.scheduledFor, legacy.publishedAt, legacy.dataCutoff, JSON.stringify(legacy))
    raw.prepare(
      'insert into market_open_revision_blocks (record_id, version, kind, payload_json) values (?, ?, ?, ?)'
    ).run(recordId, 1, 'readings', JSON.stringify(legacyBlock))
    raw.exec('pragma user_version = 1')
    raw.close()

    store = createMarketOpenVerdictStore(file)
    expect(store.readRevision(recordId, 1)?.version).toBe(1)
    expect(store.readReadingsBlock(recordId, 1)?.asOf).toBe(legacyBlock.asOf)
    expect(store.readIntradayWatchStatusOutcome(recordId, 1)).toEqual({ state: 'missing' })
    expect(store.saveIntradayWatchStatus({
      recordId, version: 1, checkedAt: '2026-12-26T01:00:00.000Z', uncheckedCategories: ['news']
    })).toBe('inserted')
    expect(store.readIntradayWatchStatusOutcome(recordId, 1)).toMatchObject({
      state: 'available', status: { checkedAt: '2026-12-26T01:00:00.000Z' }
    })
  })

  it('旧 revision 没有 timeline 照读；带 timeline 的 revision 通过校验并保存', () => {
    store = createMarketOpenVerdictStore(join(dir, 'verdict-timeline.sqlite'))
    const recordId = 'zodiac-rooster:open08:2026-12-26'
    expect(store.appendRevision(revision(recordId, 1))).toBe('inserted')
    expect(store.readRevision(recordId, 1)?.timeline).toBeUndefined()
    const withTimeline = {
      ...revision(recordId, 2),
      timeline: {
        schemaVersion: 1 as const,
        queuedAt: '2026-12-26T00:00:05.000Z',
        startedAt: '2026-12-26T00:00:06.000Z',
        snapshotFrozenAt: '2026-12-26T00:00:05.500Z',
        validatedAt: '2026-12-26T00:01:30.000Z',
        publishedAt: '2026-12-26T00:01:30.000Z',
        completedAt: null
      }
    }
    expect(store.appendRevision(withTimeline)).toBe('inserted')
    expect(store.readRevision(recordId, 2)?.timeline).toEqual(withTimeline.timeline)
    expect(store.appendRevision({
      ...revision(recordId, 3),
      timeline: { ...withTimeline.timeline, validatedAt: 'not-a-time' }
    })).toBe('unavailable')
  })
})
