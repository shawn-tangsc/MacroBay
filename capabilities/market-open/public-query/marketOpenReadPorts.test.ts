import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  configureMarketOpenReadPorts,
  marketOpenReadPorts
} from './marketOpenReadPorts'
import { marketOpenRecordIdOf, verdictExpiresAtOf, type RecordRevision } from '../contracts/verdictRecord'
import { intradayEventGroupIdOf, intradayTriggerEventKeyOf } from '../contracts/triggerKeys'
import { createMarketOpenVerdictStore, type MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

const dir = mkdtempSync(join(tmpdir(), 'mb-market-open-ports-'))
let store: MarketOpenVerdictStore | undefined

afterEach(() => {
  configureMarketOpenReadPorts(undefined)
  store?.close()
  store = undefined
})

const DAY26 = marketOpenRecordIdOf('2026-12-26')
const DAY27 = marketOpenRecordIdOf('2026-12-27')
const DAY28 = marketOpenRecordIdOf('2026-12-28')

function instrument(instrument: 'btc' | 'eth', direction: 'bullish' | 'bearish' | 'range', expiresAt: string) {
  return {
    instrument,
    priceBasis: { sourceId: 'binance-spot', symbol: instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT', kind: 'spot' as const, quoteCurrency: 'USDT' as const },
    startPrice: instrument === 'btc' ? 90000 : 3000,
    sigma20d: { value: 0.02, sampleCount: 20, method: 'utc-day-close-returns-20d-v1' as const, fromDay: '2026-11-26', toDay: '2026-12-25', resolution: '1h' as const },
    neutralReturnBand: { upper: 0.01, lower: -0.01 },
    keyLevels: { above: null, below: null },
    confidence: 'medium' as const,
    confidenceReasons: [],
    horizons: [{
      horizon: '24h' as const, direction, noCallReason: null, allocation: 'normal' as const, expiresAt,
      invalidation: [], watchpoints: []
    }],
    why: { text: '原因', readingRefs: ['f1'] }
  }
}

function revision(recordId: string, version: number, options: Readonly<{
  scheduledFor: string
  publishedAt: string
  instruments: ReturnType<typeof instrument>[]
  manualRefresh?: boolean
}>): RecordRevision {
  return {
    recordId, slotKey: recordId, version,
    publishedAt: options.publishedAt,
    scheduledFor: options.scheduledFor,
    dataCutoff: options.scheduledFor,
    runId: `run-${recordId}-${version}`,
    snapshot: { id: `snap-${version}`, sha256: `hash-${version}` },
    instruments: options.instruments,
    ...(options.manualRefresh === undefined ? {} : { manualRefresh: options.manualRefresh })
  }
}

function configure(now = '2026-12-27T12:00:00.000Z') {
  store = createMarketOpenVerdictStore(join(dir, `verdict-${Math.random().toString(36).slice(2)}.sqlite`))
  configureMarketOpenReadPorts({ store, now: () => now })
  return store
}

describe('market-open 读口', () => {
  it('未配置 store → 一律 unreadable（store-unconfigured），不返回空集/成功', async () => {
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: DAY26 }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-unconfigured' })
    expect(await marketOpenReadPorts.listMarketOpenRecords({}))
      .toEqual({ state: 'unreadable', reasonCode: 'store-unconfigured' })
  })

  it('记录 / 版本 / 冻结块 / 失效事件 / 求值 / 盘中附注按版本读回；缺的版本是 missing 不是空', async () => {
    const s = configure()
    const scheduledFor = '2026-12-26T00:00:00.000Z'
    const publishedAt = '2026-12-26T00:03:00.000Z'
    const expiresAt = verdictExpiresAtOf(publishedAt, '24h')
    const v1 = revision(DAY26, 1, { scheduledFor, publishedAt, instruments: [instrument('btc', 'bullish', expiresAt)] })
    const v2 = revision(DAY26, 2, {
      scheduledFor, publishedAt: '2026-12-26T05:00:00.000Z',
      instruments: [instrument('eth', 'range', '2026-12-27T05:00:00.000Z')], manualRefresh: true
    })
    s.appendRevision(v1)
    s.appendRevision(v2)
    s.appendReadingsBlock(DAY26, 2, { schemaVersion: 1, asOf: publishedAt, domains: [{ domain: 'cross-asset', state: 'available', items: [] }] })
    s.appendChartSeriesBlock(DAY26, 2, { schemaVersion: 1, asOf: publishedAt, series: [{ key: 'btc-24h', state: 'missing', reasonCode: 'no-series', points: [] }] })
    s.appendInvalidationEvent({
      recordId: DAY26, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      triggeredAt: '2026-12-26T10:00:00.000Z', confirmation: '1h-close', closeAt: '2026-12-26T10:00:00.000Z',
      observedAt: '2026-12-26T10:00:00.000Z', observedValue: 93100, sourceId: 'binance-spot'
    })
    s.recordInvalidationCheck({
      recordId: DAY26, version: 2, instrument: 'eth', horizon: '24h', conditionIndex: 0,
      state: 'undetermined', reasonCode: 'close-not-yet', checkedAt: '2026-12-26T08:30:00.000Z'
    })
    s.appendIntradayAnomaly({
      anomalyId: 'a1', recordId: DAY26, version: 2, ruleId: 'R2', ruleVersion: 'v1', asset: 'eth',
      triggerKey: '1h:2026-12-26T13:00:00.000Z', dedupeKey: 'd1', createdAt: '2026-12-26T13:00:05.000Z',
      closeAt: '2026-12-26T13:00:00.000Z', observedValue: 2990, threshold: '<=3040', reviewId: 'rv1'
    })
    s.appendIntradayReview({
      reviewId: 'rv1', anomalyIds: ['a1'], recordId: DAY26, version: 2,
      triggerKey: '1h:2026-12-26T13:00:00.000Z', assetScope: 'eth', analysisRunId: 'run-1',
      status: 'succeeded', createdAt: '2026-12-26T13:00:06.000Z',
      completedAt: '2026-12-26T13:02:00.000Z', dataCutoff: '2026-12-26T13:00:00.000Z',
      output: {
        schemaVersion: 1, happened: { text: '发生了什么', readingRefs: ['f1'] },
        implication: { text: '意味着什么', readingRefs: ['f2'] },
        standing: [{ instrument: 'eth', value: 'holds' }], watchNext: { text: '盯什么' }
      }
    })

    const record = await marketOpenReadPorts.queryMarketOpenRecord({ recordId: DAY26 })
    expect(record).toMatchObject({
      state: 'available',
      record: { recordId: DAY26, latestPublishedVersion: 2 }
    })
    if (record.state === 'available') {
      expect(record.record.versions.map((entry) => [entry.version, entry.manualRefresh])).toEqual([[1, false], [2, true]])
    }

    const rev2 = await marketOpenReadPorts.queryMarketOpenRevision({ recordId: DAY26, version: 2 })
    expect(rev2.state).toBe('available')
    if (rev2.state === 'available') {
      expect(rev2.revision.version).toBe(2)
      expect(rev2.invalidations).toEqual([])
      expect(rev2.invalidationChecks.map((check) => check.reasonCode)).toEqual(['close-not-yet'])
      expect(rev2.intradayReviews.map((review) => review.reviewId)).toEqual(['rv1'])
    }
    const rev1 = await marketOpenReadPorts.queryMarketOpenRevision({ recordId: DAY26, version: 1 })
    expect(rev1.state === 'available' && rev1.invalidations[0]?.confirmation).toBe('1h-close')
    expect(await marketOpenReadPorts.queryMarketOpenRevision({ recordId: DAY26, version: 9 }))
      .toEqual({ state: 'missing' })

    const readings = await marketOpenReadPorts.queryMarketOpenReadings({ recordId: DAY26, version: 2 })
    expect(readings.state).toBe('available')
    expect(await marketOpenReadPorts.queryMarketOpenChartSeries({ recordId: DAY26, version: 2 }))
      .toMatchObject({ state: 'available', charts: { series: [{ key: 'btc-24h', state: 'missing' }] } })
    expect(await marketOpenReadPorts.queryMarketOpenReadings({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'missing' })

    const intraday = await marketOpenReadPorts.queryMarketOpenIntradayReviews({ recordId: DAY26, version: 2 })
    expect(intraday).toMatchObject({ state: 'available', count: 1 })
    if (intraday.state === 'available') {
      expect(intraday.reviews[0]).toMatchObject({
        reviewId: 'rv1', status: 'succeeded', triggeredAt: '2026-12-26T13:00:00.000Z',
        dataCutoff: '2026-12-26T13:00:00.000Z',
        output: { standing: [{ instrument: 'eth', value: 'holds' }] }
      })
      expect(intraday.reviews[0]?.anomalies.map((anomaly) => anomaly.anomalyId)).toEqual(['a1'])
    }
  })

  it('上一次判断：同记录上一版优先；第 1 版回退到上一日最新版；没有就是 none', async () => {
    const s = configure()
    s.appendRevision(revision(DAY26, 1, { scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T00:01:00.000Z', instruments: [instrument('btc', 'bullish', '2026-12-27T00:01:00.000Z')] }))
    s.appendRevision(revision(DAY26, 2, { scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T04:00:00.000Z', instruments: [instrument('btc', 'bearish', '2026-12-27T04:00:00.000Z')] }))
    s.appendRevision(revision(DAY27, 1, { scheduledFor: '2026-12-27T00:00:00.000Z', publishedAt: '2026-12-27T00:02:00.000Z', instruments: [instrument('btc', 'range', '2026-12-28T00:02:00.000Z')] }))

    const manual = await marketOpenReadPorts.queryMarketOpenPreviousRevision({ recordId: DAY26, version: 2 })
    expect(manual).toMatchObject({ state: 'available', revision: { recordId: DAY26, version: 1 } })
    const day = await marketOpenReadPorts.queryMarketOpenPreviousRevision({ recordId: DAY27, version: 1 })
    expect(day).toMatchObject({ state: 'available', revision: { recordId: DAY26, version: 2 } })
    expect(await marketOpenReadPorts.queryMarketOpenPreviousRevision({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'none' })
  })

  it('往期行 = 最新已发布版 × 标的：倒序、UTC 窗、筛选、游标分页、状态读侧派生', async () => {
    const s = configure('2026-12-27T12:00:00.000Z')
    s.appendRevision(revision(DAY26, 1, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T00:03:00.000Z',
      instruments: [instrument('btc', 'bullish', '2026-12-27T00:03:00.000Z'), instrument('eth', 'bearish', '2026-12-27T00:03:00.000Z')]
    }))
    s.appendRevision(revision(DAY27, 1, {
      scheduledFor: '2026-12-27T00:00:00.000Z', publishedAt: '2026-12-27T00:02:00.000Z',
      instruments: [instrument('btc', 'range', '2026-12-28T00:02:00.000Z'), instrument('eth', 'bullish', '2026-12-28T00:02:00.000Z')],
      manualRefresh: true
    }))
    s.appendInvalidationEvent({
      recordId: DAY26, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      triggeredAt: '2026-12-26T20:00:00.000Z', confirmation: '1h-close', closeAt: '2026-12-26T20:00:00.000Z',
      observedAt: '2026-12-26T20:00:00.000Z', observedValue: 93000, sourceId: 'binance-spot'
    })

    const all = await marketOpenReadPorts.listMarketOpenRecords({})
    expect(all.state).toBe('available')
    if (all.state !== 'available') return
    // scheduledFor 倒序；同日标的按 btc、eth。
    expect(all.rows.map((row) => [row.recordId, row.instrument, row.direction, row.status, row.manualRefresh])).toEqual([
      [DAY27, 'btc', 'range', 'pending-review', true],
      [DAY27, 'eth', 'bullish', 'pending-review', true],
      [DAY26, 'btc', 'bullish', 'invalidated', false],
      [DAY26, 'eth', 'bearish', 'expired', false]
    ])

    const btcOnly = await marketOpenReadPorts.listMarketOpenRecords({ instrument: 'btc' })
    expect(btcOnly.state === 'available' && btcOnly.rows.map((row) => row.recordId)).toEqual([DAY27, DAY26])
    const invalidated = await marketOpenReadPorts.listMarketOpenRecords({ status: 'invalidated' })
    expect(invalidated.state === 'available' && invalidated.rows.map((row) => row.recordId)).toEqual([DAY26])
    const window = await marketOpenReadPorts.listMarketOpenRecords({ from: '2026-12-27T00:00:00.000Z', to: '2026-12-28T00:00:00.000Z' })
    expect(window.state === 'available' && window.rows.every((row) => row.recordId === DAY27)).toBe(true)

    const page1 = await marketOpenReadPorts.listMarketOpenRecords({ limit: 2 })
    expect(page1.state).toBe('available')
    if (page1.state !== 'available') return
    expect(page1.rows).toHaveLength(2)
    expect(page1.nextCursor).toBeDefined()
    const page2 = await marketOpenReadPorts.listMarketOpenRecords({ limit: 2, cursor: page1.nextCursor })
    expect(page2.state).toBe('available')
    if (page2.state !== 'available') return
    expect(page2.rows.map((row) => [row.recordId, row.instrument])).toEqual([[DAY26, 'btc'], [DAY26, 'eth']])
    expect(page2.nextCursor).toBeUndefined()
    expect(await marketOpenReadPorts.listMarketOpenRecords({ cursor: 'not-a-cursor' }))
      .toEqual({ state: 'unreadable', reasonCode: 'invalid-cursor' })
  })

  it('复盘读口：queryMarketOpenVerdicts 按 scheduledFor 窗返回版本与失效事件；checks 读回', async () => {
    const s = configure()
    s.appendRevision(revision(DAY26, 1, { scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T00:01:00.000Z', instruments: [instrument('btc', 'bullish', '2026-12-27T00:01:00.000Z')] }))
    s.appendRevision(revision(DAY27, 1, { scheduledFor: '2026-12-27T00:00:00.000Z', publishedAt: '2026-12-27T00:01:00.000Z', instruments: [instrument('btc', 'bearish', '2026-12-28T00:01:00.000Z')] }))
    s.appendInvalidationEvent({
      recordId: DAY26, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      triggeredAt: '2026-12-26T20:00:00.000Z', confirmation: '1h-close', closeAt: '2026-12-26T20:00:00.000Z',
      observedAt: '2026-12-26T20:00:00.000Z', observedValue: 93000, sourceId: 'binance-spot'
    })
    const verdicts = await marketOpenReadPorts.queryMarketOpenVerdicts({ from: '2026-12-26T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z' })
    expect(verdicts.state).toBe('available')
    if (verdicts.state === 'available') {
      expect(verdicts.revisions.map((entry) => entry.recordId)).toEqual([DAY26])
      expect(verdicts.invalidations.map((event) => event.observedValue)).toEqual([93000])
    }
    expect(await marketOpenReadPorts.queryMarketOpenInvalidationChecks({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'available', checks: [] })
  })

  it('新版本读口：nextVersion 与「和谁比」；盘中复判按 run 的 triggerEventKey/eventGroupId 关联原版本', async () => {
    const s = configure()
    s.appendRevision(revision(DAY26, 1, { scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T00:01:00.000Z', instruments: [instrument('btc', 'bullish', '2026-12-27T00:01:00.000Z')] }))
    expect(await marketOpenReadPorts.queryMarketOpenNextVersion({ recordId: DAY26 })).toEqual({ state: 'available', version: 2 })
    expect(await marketOpenReadPorts.queryMarketOpenNextVersion({ recordId: DAY27 })).toEqual({ state: 'available', version: 1 })
    // 新记录（v1）和上一日最新版比；同记录再出新版和本记录最新版比。
    expect(await marketOpenReadPorts.queryMarketOpenPreviousForNewRevision({ recordId: DAY27 }))
      .toMatchObject({ state: 'available', revision: { recordId: DAY26, version: 1 } })
    expect(await marketOpenReadPorts.queryMarketOpenPreviousForNewRevision({ recordId: DAY26 }))
      .toMatchObject({ state: 'available', revision: { recordId: DAY26, version: 1 } })

    s.appendIntradayAnomaly({
      anomalyId: 'a9', recordId: DAY26, version: 1, ruleId: 'R2', ruleVersion: 'v1', asset: 'btc',
      triggerKey: '1h:2026-12-26T13:00:00.000Z', dedupeKey: 'd9', createdAt: '2026-12-26T13:00:05.000Z', reviewId: 'rv9'
    })
    s.appendIntradayReview({
      reviewId: 'rv9', anomalyIds: ['a9'], recordId: DAY26, version: 1,
      triggerKey: '1h:2026-12-26T13:00:00.000Z', assetScope: 'btc', analysisRunId: null,
      status: 'running', createdAt: '2026-12-26T13:00:06.000Z'
    })
    const byEventKey = await marketOpenReadPorts.queryMarketOpenIntradayReviewForRun({
      triggerEventKey: intradayTriggerEventKeyOf('rv9'), eventGroupId: intradayEventGroupIdOf('rv9')
    })
    expect(byEventKey).toMatchObject({
      state: 'available',
      review: { reviewId: 'rv9', recordId: DAY26, version: 1, status: 'running' },
      revision: { recordId: DAY26, version: 1 }
    })
    if (byEventKey.state === 'available') expect(byEventKey.anomalies.map((entry) => entry.anomalyId)).toEqual(['a9'])
    const byGroup = await marketOpenReadPorts.queryMarketOpenIntradayReviewForRun({ eventGroupId: intradayEventGroupIdOf('rv9') })
    expect(byGroup.state).toBe('available')
    expect(await marketOpenReadPorts.queryMarketOpenIntradayReviewForRun({ triggerEventKey: 'other:key' }))
      .toEqual({ state: 'missing' })
  })

  it('表损坏 / 读抛错：失效事件、求值、盘中异动/复判都回 unreadable，不当成空数组', async () => {
    const path = join(dir, `verdict-corrupt-${Math.random().toString(36).slice(2)}.sqlite`)
    const s = createMarketOpenVerdictStore(path)
    store = s
    configureMarketOpenReadPorts({ store: s, now: () => '2026-12-26T12:00:00.000Z' })
    const expiresAt = verdictExpiresAtOf('2026-12-26T00:03:00.000Z', '24h')
    s.appendRevision(revision(DAY26, 1, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt: '2026-12-26T00:03:00.000Z',
      instruments: [instrument('btc', 'bullish', expiresAt)]
    }))
    s.appendInvalidationEvent({
      recordId: DAY26, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      triggeredAt: '2026-12-26T01:00:00.000Z', confirmation: '1h-close', closeAt: '2026-12-26T01:00:00.000Z',
      observedAt: '2026-12-26T01:00:00.000Z', observedValue: 93000, sourceId: 'binance-futures-positioning'
    })
    s.recordInvalidationCheck({
      recordId: DAY26, version: 1, instrument: 'btc', horizon: '24h', conditionIndex: 0,
      state: 'not-met', observedAt: '2026-12-26T01:00:00.000Z', checkedAt: '2026-12-26T01:01:00.000Z'
    })
    s.appendIntradayAnomaly({
      anomalyId: 'a1', recordId: DAY26, version: 1, ruleId: 'R2', ruleVersion: 'v1', asset: 'btc',
      triggerKey: '1h:2026-12-26T01:00:00.000Z', dedupeKey: 'd1', createdAt: '2026-12-26T01:00:05.000Z'
    })
    s.appendIntradayReview({
      reviewId: 'rv1', anomalyIds: ['a1'], recordId: DAY26, version: 1,
      triggerKey: '1h:2026-12-26T01:00:00.000Z', assetScope: 'btc', analysisRunId: null,
      status: 'running', createdAt: '2026-12-26T01:00:06.000Z'
    })
    // 把四张表各写坏一行（模拟表损坏 / 读抛错），读口必须报 unreadable 而不是空集。
    const raw = openSqliteDatabase(path)
    raw.exec("update market_open_invalidation_events set payload_json = '{bad'")
    raw.exec("update market_open_invalidation_checks set payload_json = '{bad'")
    raw.exec("update market_open_intraday_anomalies set payload_json = '{bad'")
    raw.exec("update market_open_intraday_reviews set payload_json = '{bad'")
    raw.close()

    expect(await marketOpenReadPorts.queryMarketOpenRevision({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-read-failed' })
    expect(await marketOpenReadPorts.queryMarketOpenInvalidationChecks({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-read-failed' })
    expect(await marketOpenReadPorts.queryMarketOpenIntradayReviews({ recordId: DAY26, version: 1 }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-read-failed' })
  })

  it('盘中检查状态：读口返回真实 checked / lastCheckedAt / uncheckedCategories；没查过不冒充已检查', async () => {
    const s = configure('2026-12-26T02:05:00.000Z')
    const publishedAt = '2026-12-26T00:03:00.000Z'
    const expiresAt = verdictExpiresAtOf(publishedAt, '24h')
    s.appendRevision(revision(DAY26, 1, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt,
      instruments: [instrument('btc', 'bullish', expiresAt)]
    }))
    s.appendRevision(revision(DAY26, 2, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt,
      instruments: [instrument('btc', 'bullish', expiresAt)]
    }))
    s.saveIntradayWatchStatus({
      recordId: DAY26, version: 1, checkedAt: '2026-12-26T02:04:00.000Z',
      uncheckedCategories: ['positioning', 'news']
    })
    expect(await marketOpenReadPorts.queryMarketOpenIntradayReviews({ recordId: DAY26, version: 1 })).toMatchObject({
      state: 'available', checked: true,
      lastCheckedAt: '2026-12-26T02:04:00.000Z', checkedAt: '2026-12-26T02:04:00.000Z',
      uncheckedCategories: ['positioning', 'news']
    })
    // 作业还没记录过的版本：checked=false、没有检查时刻、不编未检查类别。
    expect(await marketOpenReadPorts.queryMarketOpenIntradayReviews({ recordId: DAY26, version: 2 })).toMatchObject({
      state: 'available', checked: false, lastCheckedAt: null, checkedAt: null, uncheckedCategories: []
    })
  })

  it('引用出处解析：fact 句柄 → 冻结读数键/归属卡/原主/来源/数据截至；未冻结的 ref 明确标 missing', async () => {
    const s = configure()
    const publishedAt = '2026-12-26T00:03:00.000Z'
    const expiresAt = verdictExpiresAtOf(publishedAt, '24h')
    s.appendRevision(revision(DAY26, 1, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt,
      instruments: [instrument('btc', 'bullish', expiresAt)]
    }))
    s.appendReadingsBlock(DAY26, 1, {
      schemaVersion: 1,
      asOf: publishedAt,
      domains: [
        {
          domain: 'rates', state: 'available',
          items: [{
            metric: 'us-10y-yield', subject: 'us-treasury', value: 4.25, unit: 'percent',
            observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity',
            sourceLabel: 'fred-rates-liquidity', factRef: 'f1'
          }]
        },
        {
          domain: 'calendar', state: 'available',
          items: [{
            metric: 'event-name', subject: 'economic-indicator', value: '美国 11 月 PCE',
            observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'macro-calendar-narwhal-economic-data',
            sourceLabel: 'macro-calendar-narwhal-economic-data', factRef: 'f-cal'
          }]
        }
      ],
      facts: [
        {
          factRef: 'f1', group: 'rates', metric: 'us-10y-yield', subject: 'us-treasury',
          owner: 'macro-research', sourceId: 'fred-rates-liquidity',
          sourceLabel: 'fred-rates-liquidity', observedAt: '2026-12-25T00:00:00.000Z'
        },
        {
          factRef: 'f-cross', group: 'cross-asset', metric: 'price-return-24h', subject: 'BTC',
          owner: 'market-watch', sourceId: 'binance-spot-market',
          sourceLabel: 'binance-spot-market', observedAt: '2026-12-26T00:00:00.000Z'
        },
        {
          factRef: 'f-cal', group: 'calendar', metric: 'event-name', subject: 'economic-indicator',
          owner: 'event-watch', sourceId: 'macro-calendar-narwhal-economic-data',
          sourceLabel: 'macro-calendar-narwhal-economic-data', observedAt: '2026-12-25T00:00:00.000Z'
        }
      ]
    })
    const resolved = await marketOpenReadPorts.queryMarketOpenReadingSources({
      recordId: DAY26, version: 1, refs: ['f1', 'f-cross', 'f1', 'f-unknown']
    })
    expect(resolved).toEqual({
      state: 'available',
      sources: [
        {
          state: 'resolved', ref: 'f1', factRef: 'f1', group: 'rates', metric: 'us-10y-yield',
          subject: 'us-treasury', owner: 'macro-research', sourceId: 'fred-rates-liquidity',
          sourceLabel: 'fred-rates-liquidity', observedAt: '2026-12-25T00:00:00.000Z'
        },
        {
          state: 'resolved', ref: 'f-cross', factRef: 'f-cross', group: 'cross-asset',
          metric: 'price-return-24h', subject: 'BTC', owner: 'market-watch',
          sourceId: 'binance-spot-market', sourceLabel: 'binance-spot-market',
          observedAt: '2026-12-26T00:00:00.000Z'
        },
        { state: 'missing', ref: 'f-unknown', reasonCode: 'reading-source-not-frozen' }
      ]
    })
    expect(await marketOpenReadPorts.queryMarketOpenReadingSources({ recordId: DAY26, version: 9, refs: ['f1'] }))
      .toEqual({ state: 'missing' })
  })

  it('手动重新判断状态：从分析运行行派生 running / failed + failureCode / none；只认酉鸡自己的手动运行', async () => {
    const s = createMarketOpenVerdictStore(join(dir, `verdict-manual-${Math.random().toString(36).slice(2)}.sqlite`))
    store = s
    type Run = Readonly<{ triggerKey: string; status: string; queuedAt: string; moduleId?: string | null; failureCode?: string | null; failureDetailCode?: string | null }>
    let runs: Run[] = []
    let throwOnRuns = false
    configureMarketOpenReadPorts({
      store: s, now: () => '2026-12-26T03:10:00.000Z', timeZone: () => 'Asia/Shanghai',
      repository: { listRuns: () => { if (throwOnRuns) throw new Error('analysis-repository-unavailable'); return runs } }
    })
    const publishedAt = '2026-12-26T00:03:00.000Z'
    s.appendRevision(revision(DAY26, 1, {
      scheduledFor: '2026-12-26T00:00:00.000Z', publishedAt,
      instruments: [instrument('btc', 'bullish', verdictExpiresAtOf(publishedAt, '24h'))]
    }))
    const statusOf = () => marketOpenReadPorts.queryMarketOpenManualRefreshStatus({ recordId: DAY26 })
    expect(await statusOf()).toEqual({ state: 'available', status: 'none' })

    runs = [{ triggerKey: 'manual.refresh', status: 'running', queuedAt: '2026-12-26T02:00:00.000Z' }]
    expect(await statusOf()).toEqual({ state: 'available', status: 'running' })
    runs = [{ triggerKey: 'manual.initial', status: 'queued', queuedAt: '2026-12-26T02:00:00.000Z' }]
    expect(await statusOf()).toEqual({ state: 'available', status: 'running' })

    runs = [{ triggerKey: 'manual.refresh', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: '2026-12-26T02:00:00.000Z' }]
    expect(await statusOf()).toEqual({ state: 'available', status: 'failed', failureCode: 'analysis-provider-error' })
    runs = [{ triggerKey: 'manual.refresh', status: 'failed', failureDetailCode: 'analysis-timeout', queuedAt: '2026-12-26T02:00:00.000Z' }]
    expect(await statusOf()).toEqual({ state: 'available', status: 'failed', failureCode: 'analysis-timeout' })
    runs = [{ triggerKey: 'manual.refresh', status: 'cancelled', queuedAt: '2026-12-26T02:00:00.000Z' }]
    expect(await statusOf()).toEqual({ state: 'available', status: 'failed', failureCode: 'cancelled' })
    // 最新一条成功 → 不再停在上一次失败；上一日 / 别的模块 / 自动档的运行都不算。
    runs = [
      { triggerKey: 'manual.refresh', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: '2026-12-26T01:00:00.000Z' },
      { triggerKey: 'manual.refresh', status: 'succeeded', queuedAt: '2026-12-26T02:00:00.000Z' },
      { triggerKey: 'schedule.daily.open', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: '2026-12-26T02:01:00.000Z' },
      { triggerKey: 'manual.refresh', status: 'failed', failureCode: 'analysis-provider-error', moduleId: 'ust-rates', queuedAt: '2026-12-26T02:02:00.000Z' },
      { triggerKey: 'manual.refresh', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: '2026-12-25T02:00:00.000Z' }
    ]
    expect(await statusOf()).toEqual({ state: 'available', status: 'none' })

    throwOnRuns = true
    expect(await statusOf()).toEqual({ state: 'unreadable', reasonCode: 'analysis-runs-unreadable' })
  })
})
