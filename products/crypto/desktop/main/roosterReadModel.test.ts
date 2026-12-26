import { describe, expect, it } from 'vitest'

import type { RecordRevision } from '@capabilities/market-open/browser'

import { readRoosterRecords, readRoosterRevision, readRoosterToday, type MarketOpenReadPortShape, type RoosterReadDeps } from './roosterReadModel'

const at = '2026-12-26T00:00:00.000Z'
const expires = '2026-12-27T00:00:00.000Z'

function revision(overrides: Partial<RecordRevision> = {}): RecordRevision {
  return {
    recordId: 'rec-1',
    slotKey: 'zodiac-rooster:open08:2026-12-26',
    version: 1,
    publishedAt: at,
    scheduledFor: at,
    dataCutoff: '2026-12-25T23:55:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    instruments: [{
      instrument: 'btc',
      priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' },
      startPrice: 90200,
      sigma20d: { value: 0.02, sampleCount: 20, method: 'utc-day-close-returns-20d-v1', fromDay: '2026-12-05', toDay: '2026-12-25', resolution: '1h' },
      neutralReturnBand: { upper: 0.01, lower: -0.01 },
      keyLevels: {
        above: { price: 92400, basis: '24h-high', observedAt: at },
        below: { price: 88900, basis: '24h-low', observedAt: at }
      },
      confidence: 'low',
      confidenceReasons: [{ code: 'direction-opposite' }],
      horizons: [
        {
          horizon: '24h',
          direction: 'bearish',
          noCallReason: null,
          allocation: 'normal',
          expiresAt: expires,
          invalidation: [{
            condition: { kind: 'price', instrument: 'btc', confirmation: '1h-close', comparator: 'above', levelRef: '24h-high', windowEnd: expires },
            resolvedLevel: 92400,
            baseline: null
          }],
          watchpoints: [{ text: '盯 92,400', windowEnd: expires }]
        },
        { horizon: '7d', direction: 'bullish', noCallReason: null, allocation: null, expiresAt: expires, invalidation: [], watchpoints: [] },
        { horizon: '30d', direction: 'bullish', noCallReason: null, allocation: null, expiresAt: expires, invalidation: [], watchpoints: [] }
      ],
      why: { text: '实际利率与美元走强', evidenceRefIds: ['f1'] },
      counterEvidence: { text: '资金费率转负', readingRefs: ['f2'] },
      weighBack: '仍看跌',
      flipConditions: [{ text: '若回落', toDirection: 'bullish', readingRefs: ['f3'] }],
      changeSinceLast: { state: 'present', verdict: 'maintain', changed: [], why: '理由未变', readingRefs: [] },
      impactOnInstrument: '承压'
    }],
    transmission: {
      links: [{ text: '利率上行 → 美元走强', readingRefs: ['f1'] }],
      dominantDriver: { text: '实际利率', readingRefs: ['f1'] }
    },
    ...overrides
  }
}

function depsOf(port: MarketOpenReadPortShape): RoosterReadDeps {
  return {
    readPorts: { get: <T,>() => port as unknown as T },
    timeZone: 'Asia/Shanghai',
    getLanguage: async () => 'zh-CN',
    now: () => '2026-12-26T01:00:00.000Z'
  }
}

type RecordsResult = Awaited<ReturnType<NonNullable<MarketOpenReadPortShape['listMarketOpenRecords']>>>
const recordsPort = (result: RecordsResult): MarketOpenReadPortShape => ({ listMarketOpenRecords: async () => result })

describe('酉鸡产品读模型', () => {
  it('今天已发布：按读者时区找今天的记录与最新版', async () => {
    const view = await readRoosterToday(depsOf(recordsPort({
      state: 'available',
      rows: [{ recordId: 'rec-1', version: 2, scheduledFor: at, publishedAt: at, manualRefresh: true, instrument: 'btc', direction: 'bearish', allocation: 'normal', status: 'pending-review' }]
    })))
    expect(view).toEqual({ state: 'published', recordId: 'rec-1', latestVersion: 2, generating: false })
  })

  it('今天没有记录且没有 slot 状态：今天还没出', async () => {
    const view = await readRoosterToday(depsOf(recordsPort({ state: 'available', rows: [] })))
    expect(view.state).toBe('not-yet')
  })

  it('slot 状态失败：今天没出来并带具名原因', async () => {
    const view = await readRoosterToday(depsOf({
      listMarketOpenRecords: async () => ({ state: 'available', rows: [] }),
      queryMarketOpenSlotStatus: async () => ({
        state: 'available',
        slots: [{ scheduledFor: at, state: 'failed', failureCode: 'model-no-response' }]
      })
    }))
    expect(view).toMatchObject({ state: 'failed', failureCode: 'model-no-response' })
  })

  it('slot 映射：running / retrying / missed / not-due / published / unreadable 各归其位', async () => {
    const slot = async (entry: Readonly<{ state: 'running' | 'retrying' | 'failed' | 'missed' | 'not-due' | 'published'; failureCode?: string; retry?: { attempt: number; nextAt?: string }; recordId?: string; latestVersion?: number }> | null, state: 'available' | 'unreadable' = 'available') => readRoosterToday(depsOf({
      listMarketOpenRecords: async () => ({ state: 'available', rows: [] }),
      queryMarketOpenSlotStatus: async () => state === 'unreadable'
        ? { state: 'unreadable', reasonCode: 'store-read-failed' }
        : { state: 'available', slots: entry === null ? [] : [{ scheduledFor: at, ...entry }] }
    }))
    await expect(slot({ state: 'running' })).resolves.toMatchObject({ state: 'running', scheduledFor: at })
    await expect(slot({ state: 'retrying', retry: { attempt: 1, nextAt: at } })).resolves.toMatchObject({ state: 'retrying', attempt: 1, nextAt: at })
    await expect(slot({ state: 'failed', failureCode: 'model-no-response' })).resolves.toMatchObject({ state: 'failed', failureCode: 'model-no-response' })
    await expect(slot({ state: 'missed' })).resolves.toMatchObject({ state: 'failed', failureCode: 'missed' })
    await expect(slot({ state: 'not-due' })).resolves.toMatchObject({ state: 'not-yet' })
    await expect(slot({ state: 'published', recordId: 'rec-1', latestVersion: 2 })).resolves.toEqual({ state: 'published', recordId: 'rec-1', latestVersion: 2, generating: false })
    await expect(slot(null, 'unreadable')).resolves.toEqual({ state: 'unavailable', reasonCode: 'store-read-failed' })
  })

  it('已发布时槽位仍在跑：generating 为 true', async () => {
    const view = await readRoosterToday(depsOf({
      listMarketOpenRecords: async () => ({ state: 'available', rows: [{ recordId: 'rec-1', version: 1, scheduledFor: at, publishedAt: at, manualRefresh: false, instrument: 'btc', direction: 'bearish', allocation: 'normal', status: 'pending-review' }] }),
      queryMarketOpenSlotStatus: async () => ({ state: 'available', slots: [{ scheduledFor: at, state: 'running' }] })
    }))
    expect(view).toMatchObject({ state: 'published', generating: true })
  })

  it('置信理由透出支持/反对域计数', async () => {
    const base = revision()
    const instrument = base.instruments[0]!
    const withBalance: RecordRevision = {
      ...base,
      instruments: [{ ...instrument, confidenceReasons: [{ code: 'support-oppose', supportDomains: 3, opposeDomains: 1 }] }]
    }
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: withBalance, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.calls[0]?.confidenceReasonCodes).toEqual(['support-oppose'])
    expect(view?.calls[0]?.confidenceSupportDomains).toBe(3)
    expect(view?.calls[0]?.confidenceOpposeDomains).toBe(1)
  })

  it('修订映射：1 小时收盘失效句、和上次比、主线、可刷新条件', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view).not.toBeNull()
    expect(view?.calls[0]?.invalidation[0]?.sentence).toBe('1 小时收在 92,400 以上就不算数')
    expect(view?.calls[0]?.changeSinceLast).toMatchObject({ kind: 'hold' })
    expect(view?.mainline.links[0]?.text).toBe('利率上行 → 美元走强')
    expect(view?.canRefresh).toBe(true)
    expect(view?.readings.state).toBe('unavailable')
    expect(view?.charts.state).toBe('unavailable')
  })

  it('查看旧版：canRefresh 为 false', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 2, versions: [{ version: 1, publishedAt: at, manualRefresh: false }, { version: 2, publishedAt: at, manualRefresh: true }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.canRefresh).toBe(false)
  })

  it('往期行映射：空列表回 empty，行回 available', async () => {
    const empty = await readRoosterRecords(depsOf(recordsPort({ state: 'available', rows: [] })), {})
    expect(empty.state).toBe('empty')
    const rows = await readRoosterRecords(depsOf(recordsPort({
      state: 'available',
      rows: [{ recordId: 'rec-2', version: 1, scheduledFor: at, publishedAt: at, manualRefresh: false, instrument: 'eth', direction: 'range', allocation: 'normal', status: 'pending-review' }],
      nextCursor: 'c1'
    })), { limit: 30 })
    expect(rows).toMatchObject({ state: 'available', nextCursor: 'c1' })
    if (rows.state === 'available') expect(rows.rows[0]).toMatchObject({ instrument: 'eth', direction24h: 'range' })
  })
})
