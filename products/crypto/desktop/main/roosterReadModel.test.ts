import { describe, expect, it } from 'vitest'

import type { RecordRevision } from '@capabilities/market-open'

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

function revisionPortOf(rev: RecordRevision): MarketOpenReadPortShape {
  return {
    queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
    queryMarketOpenRevision: async () => ({ state: 'available', revision: rev, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
    queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
    queryMarketOpenReadings: async () => ({ state: 'missing' }),
    queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
    queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
  }
}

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

  it('盘中异动：用读者固定句，不露规则编号/触发键；四段正文原样', async () => {
    const review = {
      reviewId: 'rev-1', recordId: 'rec-1', version: 1, triggerKey: 'market-open.intraday-review',
      assetScope: 'btc' as const, analysisRunId: 'run-2', status: 'succeeded' as const,
      triggeredAt: at, createdAt: at, completedAt: at, dataCutoff: at,
      anomalies: [{
        anomalyId: 'a1', ruleId: 'R2', ruleVersion: 'intraday-anomalies.v1', asset: 'btc' as const,
        triggerKey: 'btc:R2:2026-12-26T00:00:00.000Z', closeAt: at, observedAt: at, observedValue: 93000,
        threshold: 'level:92400', facts: { close: 93000, level: 92400, side: 'above' }
      }],
      output: {
        schemaVersion: 1 as const,
        happened: { text: '发生了什么原文', readingRefs: ['f1'] },
        implication: { text: '意味着什么原文', readingRefs: ['f2'] },
        standing: [{ instrument: 'btc' as const, value: 'holds' as const }],
        watchNext: { text: '接下来看什么原文' }
      }
    }
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 1, anomalies: review.anomalies, reviews: [review] })
    }), { recordId: 'rec-1', version: 1 })
    const first = view?.intraday.state === 'available' ? view.intraday.reviews[0] : undefined
    expect(first?.status).toBe('succeeded')
    expect(first?.anomalies[0]).toBe('BTC 1 小时收在 92,400 以上，升破上方价位（收 93,000）')
    expect(first?.anomalies.join(' ')).not.toContain('R2')
    expect(first?.anomalies.join(' ')).not.toContain('btc:R2')
    expect(first?.happened).toBe('发生了什么原文')
    expect(first?.implication).toBe('意味着什么原文')
    expect(first?.watchNext).toBe('接下来看什么原文')
  })

  it('复判失败：保留运行 failureCode 给页面映射，不写已不算数', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({
        state: 'available', count: 1, anomalies: [],
        reviews: [{
          reviewId: 'rev-2', recordId: 'rec-1', version: 1, triggerKey: 'market-open.intraday-review',
          assetScope: 'btc' as const, analysisRunId: 'run-3', status: 'failed' as const, failureCode: 'analysis-provider-error',
          triggeredAt: at, createdAt: at, completedAt: at, anomalies: []
        }]
      })
    }), { recordId: 'rec-1', version: 1 })
    const first = view?.intraday.state === 'available' ? view.intraday.reviews[0] : undefined
    expect(first?.status).toBe('failed')
    expect(first?.failureCode).toBe('analysis-provider-error')
    expect(view?.calls[0]?.status).toBe('pending-review')
  })

  it('版本差异：列方向/投入/关键位/失效条件/主要理由的变化；首版不编差异', async () => {
    const base = revision()
    const currentInstrument = base.instruments[0]!
    const prior24 = currentInstrument.horizons[0]!
    const current = revision({
      version: 2,
      instruments: [{
        ...currentInstrument,
        startPrice: 90500,
        keyLevels: {
          above: { price: 93000, basis: '24h-high', observedAt: at },
          below: { price: 88500, basis: '24h-low', observedAt: at }
        },
        confidence: 'medium',
        confidenceReasons: [{ code: 'support-oppose', supportDomains: 3, opposeDomains: 1 }],
        horizons: [
          {
            ...prior24,
            direction: 'bullish',
            allocation: 'less',
            invalidation: [{
              condition: { kind: 'price', instrument: 'btc', confirmation: '1h-close', comparator: 'below', levelRef: '24h-low', windowEnd: expires },
              resolvedLevel: 88500,
              baseline: null
            }]
          },
          ...currentInstrument.horizons.slice(1)
        ],
        why: { text: '新理由', evidenceRefIds: ['f1'] }
      }]
    })
    const port = (recordVersion: number, rev: RecordRevision) => ({
      queryMarketOpenRecord: async () => ({
        state: 'available' as const,
        record: {
          recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 2,
          versions: [{ version: 1, publishedAt: at, manualRefresh: false }, { version: 2, publishedAt: at, manualRefresh: true }]
        }
      }),
      queryMarketOpenRevision: async () => ({ state: 'available' as const, revision: rev, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => recordVersion === 2
        ? { state: 'available' as const, revision: base }
        : { state: 'none' as const },
      queryMarketOpenReadings: async () => ({ state: 'missing' as const }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' as const }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available' as const, count: 0, anomalies: [], reviews: [] })
    })
    const second = await readRoosterRevision(depsOf(port(2, current)), { recordId: 'rec-1', version: 2 })
    expect(second?.diff).not.toBeNull()
    if (second?.diff !== null && second?.diff !== undefined && !('unavailable' in second.diff)) {
      expect(second.diff.fromVersion).toBe(1)
      expect(second.diff.toVersion).toBe(2)
      expect(second.diff.lines.join('\n')).toContain('24 小时 看跌 → 看涨')
      expect(second.diff.lines.join('\n')).toContain('建议投入 照常 → 少')
      expect(second.diff.lines.join('\n')).toContain('上方价位 92,400 → 93,000')
      expect(second.diff.lines.join('\n')).toContain('下方价位 88,900 → 88,500')
      expect(second.diff.lines.join('\n')).toContain('失效条件')
      expect(second.diff.lines.join('\n')).toContain('主要理由')
    }
    const first = await readRoosterRevision(depsOf(port(1, base)), { recordId: 'rec-1', version: 1 })
    expect(first?.diff).toBeNull()
  })

  it('冻结图表域名与序列名用读者标签，不露内部 key；缺的仍按缺', async () => {
    const points = [{ at: '2026-12-25T00:00:00.000Z', value: 1 }, { at: '2026-12-26T00:00:00.000Z', value: 2 }]
    const series = [
      { key: 'funding-btc-7d', state: 'available' as const, points },
      { key: 'oi-btc-7d', state: 'missing' as const, reasonCode: 'derivatives-oi-not-wired', points: [] },
      { key: 'liquidation-btc-24h', state: 'available' as const, points },
      { key: 'etf-btc-20d', state: 'available' as const, points },
      { key: 'stablecoin-30d', state: 'available' as const, points },
      { key: 'feargreed-30d', state: 'available' as const, points },
      { key: 'skew-7d', state: 'missing' as const, reasonCode: 'sentiment-options-not-wired', points: [] },
      { key: 'dvol-btc-7d', state: 'available' as const, points }
    ]
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [{ domain: 'funding', state: 'available', items: [{ metric: 'funding-rate-percent', subject: 'BTC', value: 0.01, unit: '%' }] }] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.charts.state).toBe('available')
    if (view?.charts.state === 'available') {
      const domains = view.charts.domains
      expect(domains.map((domain) => domain.label)).toEqual(['资金费率', '未平仓合约', '爆仓', 'ETF 净流', '稳定币总供给', '恐惧与贪婪', '期权偏斜', 'DVOL'])
      expect(domains[0]?.series[0]?.label).toBe('BTC 资金费率')
      expect(domains[0]?.series[0]?.windowLabel).toBe('7 天')
      expect(domains[2]?.series[0]?.windowLabel).toBe('24 小时')
      expect(domains[3]?.series[0]?.windowLabel).toBe('20 个交易日')
      expect(domains[4]?.series[0]?.windowLabel).toBe('30 天')
      for (const domain of domains) {
        expect(domain.label).not.toMatch(/funding|oi-|liquidation|etf-|stablecoin-|feargreed|skew-|dvol-/u)
        for (const entry of domain.series) expect(entry.label).not.toMatch(/-7d|-24h|-20d|-30d/u)
      }
      expect(domains[1]?.state).toBe('missing')
    }
    expect(view?.readings.state).toBe('available')
    if (view?.readings.state === 'available') {
      expect(view.readings.domains[0]?.label).toBe('资金费率')
      expect(view.readings.domains[0]?.items[0]?.label).toBe('资金费率 · BTC')
    }
  })

  it('引用出处：factRef 映射到真实来源名，不再只写通用冻结读数', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [], facts: [
        { factRef: 'f1', group: 'rates', metric: 'us-10y-yield', subject: 'us-treasury', owner: 'macro-research', sourceId: 'fred', observedAt: at },
        { factRef: 'f2', group: 'funding', metric: 'funding-rate-percent', subject: 'BTC', owner: 'derivatives', sourceId: 'binance', observedAt: at }
      ] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.mainline.links[0]?.sources).toEqual(['辰龙 · 利率 · 截至 08:00'])
    expect(view?.mainline.links[0]?.domain).toBe('利率')
    expect(view?.calls[0]?.counterEvidence?.sources).toEqual(['戌狗 · 衍生品 · 截至 08:00'])
  })

  it('主线节点域标签从真实 readingRefs 的 facts group 派生；解析不到事实不编阶段名', async () => {
    const withLinks = revision({
      transmission: {
        links: [
          { text: '利率上行 → 美元走强', readingRefs: ['f1'] },
          { text: '没有冻结事实的一环', readingRefs: ['f-missing'] }
        ],
        dominantDriver: { text: '利率上行 → 美元走强', readingRefs: ['f1'] }
      }
    })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: withLinks, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [], facts: [
        { factRef: 'f1', group: 'rates', metric: 'us-10y-yield', subject: 'us-treasury', owner: 'macro-research', sourceId: 'fred', observedAt: at }
      ] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.mainline.links.map((link) => link.domain)).toEqual(['利率', null])
  })

  it('价格图高低按各窗口冻结序列算：7d 高/低不拿 24h 关键位', async () => {
    const base = revision()
    const btc = base.instruments[0]!
    const eth = { ...btc, instrument: 'eth' as const }
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision({ instruments: [btc, eth] }), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [
        { key: 'btc-24h', state: 'available', points: [{ at: '2026-12-25T01:00:00.000Z', value: 100 }, { at: '2026-12-25T02:00:00.000Z', value: 120 }, { at: '2026-12-25T03:00:00.000Z', value: 80 }] },
        { key: 'btc-7d', state: 'available', points: [{ at: '2026-12-24T00:00:00.000Z', value: 90 }, { at: '2026-12-25T00:00:00.000Z', value: 150 }, { at: '2026-12-26T00:00:00.000Z', value: 110 }] },
        { key: 'eth-24h', state: 'available', points: [{ at: '2026-12-25T01:00:00.000Z', value: 10 }, { at: '2026-12-25T02:00:00.000Z', value: 11 }] },
        { key: 'eth-7d', state: 'missing', reasonCode: 'series-empty', points: [] }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.charts.state).toBe('available')
    if (view?.charts.state !== 'available') return
    const btcChart = view.charts.price.find((entry) => entry.instrument === 'btc')
    const ethChart = view.charts.price.find((entry) => entry.instrument === 'eth')
    expect(btcChart?.levels['24h']).toMatchObject({
      upper: { price: 120, basis: '24h-high', observedAt: '2026-12-25T02:00:00.000Z' },
      lower: { price: 80, basis: '24h-low', observedAt: '2026-12-25T03:00:00.000Z' }
    })
    expect(btcChart?.levels['7d']).toMatchObject({
      upper: { price: 150, basis: '7d-high', observedAt: '2026-12-25T00:00:00.000Z' },
      lower: { price: 90, basis: '7d-low', observedAt: '2026-12-24T00:00:00.000Z' }
    })
    expect(btcChart?.levels['7d'].upper?.price).not.toBe(btcChart?.levels['24h'].upper?.price)
    expect(ethChart?.levels['7d']).toEqual({ upper: null, lower: null })
  })

  it('新读数块：7 张卡直接按域分组，跨资产事实只进来源索引', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, facts: [], domains: [
        { domain: 'rates', state: 'available', items: [{ metric: 'us-10y-yield', subject: 'us-treasury', value: 4.2, unit: '%' }] },
        { domain: 'usd', state: 'available', items: [{ metric: 'dollar-index-level', subject: 'usd-index', value: 103.4 }] },
        { domain: 'gold', state: 'available', items: [{ metric: 'gold-price-usd-oz', subject: 'gold', value: 2650 }] },
        { domain: 'nasdaq', state: 'missing', items: [] },
        { domain: 'funding', state: 'available', items: [{ metric: 'funding-rate-percent', subject: 'BTC', value: 0.01 }] },
        { domain: 'capital', state: 'available', items: [{ metric: 'etf-net-flow-usd', subject: 'BTC', value: 100 }] },
        { domain: 'sentiment', state: 'available', items: [{ metric: 'fear-greed-index', subject: 'market', value: 50 }] },
        { domain: 'calendar', state: 'available', items: [{ metric: 'event-name', subject: 'cpi', value: 'CPI' }] }
      ] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    if (view?.readings.state === 'available') {
      expect(view.readings.cards.map((card) => card.key)).toEqual(['rates', 'usd', 'gold', 'ndx', 'derivatives', 'funds', 'sentiment'])
      expect(view.readings.cards.find((card) => card.key === 'ndx')?.state).toBe('missing')
      expect(view.readings.cards.find((card) => card.key === 'rates')?.label).toBe('利率')
      expect(view.readings.domains.find((domain) => domain.domain === 'calendar')?.label).toBe('日程')
    }
  })

  it('新读数块英文标签：7 张卡与日历域都有英文读者名', async () => {
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, facts: [], domains: [
        { domain: 'rates', state: 'available', items: [] },
        { domain: 'usd', state: 'available', items: [] },
        { domain: 'gold', state: 'available', items: [] },
        { domain: 'nasdaq', state: 'available', items: [] },
        { domain: 'funding', state: 'available', items: [] },
        { domain: 'capital', state: 'available', items: [] },
        { domain: 'sentiment', state: 'available', items: [] },
        { domain: 'calendar', state: 'available', items: [] }
      ] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision({ ...depsOf(port), getLanguage: async () => 'en-US' }, { recordId: 'rec-1', version: 1 })
    if (view?.readings.state === 'available') {
      expect(view.readings.cards.map((card) => card.label)).toEqual(['Rates', 'US dollar', 'Gold', 'Nasdaq', 'Funding / open interest / liquidations', 'ETF / stablecoins', 'Fear & greed / skew / volatility'])
      expect(view.readings.domains.find((domain) => domain.domain === 'calendar')?.label).toBe('Calendar')
    }
  })

  it('依据 7 张读数卡按事实分组，不丢未归类读数，日程域独立', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [
        { domain: 'macro', state: 'available', items: [
          { metric: 'us-10y-yield', subject: 'us-treasury', value: 4.2, unit: '%' },
          { metric: 'dollar-index-level', subject: 'usd-index', value: 103.4 },
          { metric: 'gold-price-usd-oz', subject: 'gold', value: 2650, unit: 'USD/oz' },
          { metric: 'ndx-7d-return', subject: 'ndx', value: 0.01, unit: 'ratio' }
        ] },
        { domain: 'funding', state: 'available', items: [{ metric: 'funding-rate-percent', subject: 'BTC', value: 0.01, unit: '%' }] },
        { domain: 'capital', state: 'available', items: [{ metric: 'etf-net-flow-usd', subject: 'BTC', value: 100, unit: 'USD' }] },
        { domain: 'sentiment', state: 'available', items: [{ metric: 'fear-greed-index', subject: 'market', value: 50 }] },
        { domain: 'cross-asset', state: 'available', items: [{ metric: 'start-price', subject: 'BTC', value: 90000, unit: 'USDT' }] },
        { domain: 'calendar', state: 'available', items: [
          { metric: 'event-name', subject: 'consumer-price-index', value: 'CPI', observedAt: at },
          { metric: 'scheduled-at', subject: 'consumer-price-index', value: at },
          { metric: 'importance', subject: 'consumer-price-index', value: 'high' }
        ] }
      ] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.readings.state).toBe('available')
    if (view?.readings.state === 'available') {
      expect(view.readings.cards.map((card) => card.key)).toEqual(['rates', 'usd', 'gold', 'ndx', 'derivatives', 'funds', 'sentiment', 'other'])
      expect(view.readings.cards.find((card) => card.key === 'rates')?.items).toHaveLength(1)
      expect(view.readings.cards.find((card) => card.key === 'usd')?.items).toHaveLength(1)
      expect(view.readings.cards.find((card) => card.key === 'gold')?.items).toHaveLength(1)
      expect(view.readings.cards.find((card) => card.key === 'ndx')?.items).toHaveLength(1)
      expect(view.readings.cards.find((card) => card.key === 'other')?.items[0]?.label).toContain('BTC')
      expect(view.readings.domains.find((domain) => domain.domain === 'calendar')?.label).toBe('日程')
    }
  })

  it('依据读数：单位按读者语言、枚举翻读者词、缺失 metric 有中英名、出处走来源映射', async () => {
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [
        { domain: 'rates', state: 'available', items: [
          { metric: 'us-10y-yield', subject: 'us-treasury', value: 4.28, unit: 'percent', factRef: 'f-rates' },
          { metric: 'unmapped-metric', subject: 'unmapped-subject', value: 3, unit: 'percent' }
        ] },
        { domain: 'usd', state: 'available', items: [{ metric: 'dollar-index-level', subject: 'usd-index', value: 103.4, unit: 'index-point' }] },
        { domain: 'gold', state: 'available', items: [{ metric: 'gold-price-usd-oz', subject: 'gold', value: 2650, unit: 'USD/oz' }] },
        { domain: 'nasdaq', state: 'available', items: [{ metric: 'price-return-24h', subject: 'USTEC', value: 1.2, unit: 'percent' }] },
        { domain: 'funding', state: 'available', items: [
          { metric: 'funding-rate-percent', subject: 'BTC', value: 0.007514, unit: 'percent' },
          { metric: 'positioning-state', subject: 'BTC', value: 'long-crowded' },
          { metric: 'liquidation-long-usd-24h', subject: 'BTC', value: 240000000, unit: 'USD' },
          { metric: 'liquidation-short-usd-24h', subject: 'BTC', value: 120000000, unit: 'USD' },
          { metric: 'liquidation-coverage-hours', subject: 'BTC', value: 23 },
          { metric: 'net-position-long-base', subject: 'BTC', value: 1234.5, unit: 'BTC' },
          { metric: 'net-position-short-base', subject: 'BTC', value: 456.7, unit: 'BTC' },
          { metric: 'funding-rate-spread-pp', subject: 'BTC', value: 0.05, unit: 'pp' },
          { metric: 'funding-arbitrage-venues', subject: 'BTC', value: 3 }
        ] },
        { domain: 'capital', state: 'available', items: [
          { metric: 'etf-net-flow-usd', subject: 'BTC', value: 240000000, unit: 'USD' },
          { metric: 'current-usd', subject: 'stablecoins', value: 300000000000, unit: 'USD' }
        ] },
        { domain: 'sentiment', state: 'available', items: [
          { metric: 'fear-greed-index', subject: 'market', value: 42, unit: 'score' },
          { metric: 'fear-greed-band', subject: 'market', value: 'greed' },
          { metric: 'fear-greed-change-points', subject: 'market', value: 7, unit: 'points' },
          { metric: 'vix-index', subject: 'market', value: 18.5, unit: 'index' },
          { metric: 'dvol-index', subject: 'BTC', value: 52.3, unit: 'index' }
        ] }
      ], facts: [{ factRef: 'f-rates', group: 'rates', metric: 'us-10y-yield', subject: 'us-treasury', owner: 'macro-research', sourceId: 'fred', observedAt: at }] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision(depsOf(port), { recordId: 'rec-1', version: 1 })
    expect(view?.readings.state).toBe('available')
    if (view?.readings.state !== 'available') return
    expect(view.readings.cards.map((card) => card.label)).toEqual(['利率', '美元', '黄金', '纳指', '资金费率 / 未平仓 / 爆仓', 'ETF / 稳定币', '恐贪 / 偏斜 / 波动率'])
    const items = new Map(view.readings.cards.flatMap((card) => card.items.map((item) => [item.key, item] as const)))
    expect(items.get('us-10y-yield:us-treasury')?.value).toBe('4.28%')
    expect(items.get('us-10y-yield:us-treasury')?.sourceLabel).toBe('辰龙 · 利率 · 截至 08:00')
    expect(items.get('unmapped-metric:unmapped-subject')).toMatchObject({ label: '该读数', value: '3%', sourceLabel: '来源没读到' })
    expect(items.get('dollar-index-level:usd-index')?.value).toBe('103.4')
    expect(items.get('gold-price-usd-oz:gold')?.value).toBe('2,650')
    expect(items.get('price-return-24h:USTEC')).toMatchObject({ label: '24 小时价格收益', value: '+1.2%' })
    expect(items.get('funding-rate-percent:BTC')?.value).toBe('0.0075%')
    expect(items.get('positioning-state:BTC')).toMatchObject({ label: '持仓与费率组合态 · BTC', value: '多头拥挤' })
    expect(items.get('liquidation-long-usd-24h:BTC')).toMatchObject({ label: '24 小时多头爆仓额 · BTC', value: '$240M' })
    expect(items.get('liquidation-short-usd-24h:BTC')).toMatchObject({ label: '24 小时空头爆仓额 · BTC', value: '$120M' })
    expect(items.get('liquidation-coverage-hours:BTC')).toMatchObject({ label: '爆仓数据覆盖小时数 · BTC', value: '23' })
    expect(items.get('net-position-long-base:BTC')).toMatchObject({ label: '最新一小时多头净头寸 · BTC', value: '1,234.5 BTC' })
    expect(items.get('net-position-short-base:BTC')).toMatchObject({ label: '最新一小时空头净头寸 · BTC', value: '456.7 BTC' })
    expect(items.get('funding-rate-spread-pp:BTC')).toMatchObject({ label: '跨所资金费率差 · BTC', value: '0.05 个百分点' })
    expect(items.get('funding-arbitrage-venues:BTC')).toMatchObject({ label: '费率差覆盖交易所数 · BTC', value: '3' })
    expect(items.get('etf-net-flow-usd:BTC')?.value).toBe('净流入 $240M')
    expect(items.get('current-usd:stablecoins')?.value).toBe('$300B')
    expect(items.get('fear-greed-index:market')?.value).toBe('42 分')
    expect(items.get('fear-greed-band:market')?.value).toBe('贪婪')
    expect(items.get('fear-greed-change-points:market')?.value).toBe('7 点')
    expect(items.get('vix-index:market')).toMatchObject({ label: 'VIX 波动率指数 · 市场', value: '18.5' })
    expect(items.get('dvol-index:BTC')).toMatchObject({ label: '隐含波动率指数（DVOL） · BTC', value: '52.3' })
    for (const item of items.values()) {
      expect(item.label).not.toContain('liquidation-long-usd-24h')
      expect(item.label).not.toContain('vix-index')
      expect(item.label).not.toContain('dvol-index')
      expect(item.value).not.toMatch(/percent|score|index-point|long-crowded|\bgreed\b/u)
    }
    const english = await readRoosterRevision({ ...depsOf(port), getLanguage: async () => 'en-US' }, { recordId: 'rec-1', version: 1 })
    if (english?.readings.state === 'available') {
      const enItems = new Map(english.readings.cards.flatMap((card) => card.items.map((item) => [item.key, item] as const)))
      expect(enItems.get('vix-index:market')?.label).toBe('VIX volatility index · Market')
      expect(enItems.get('fear-greed-band:market')?.value).toBe('Greed')
      expect(enItems.get('fear-greed-index:market')?.value).toBe('42 pts')
      expect(enItems.get('liquidation-long-usd-24h:BTC')?.label).toBe('Long liquidations, 24h · BTC')
      expect(enItems.get('liquidation-long-usd-24h:BTC')?.value).toBe('$240M')
      expect(enItems.get('etf-net-flow-usd:BTC')?.value).toBe('Net inflow $240M')
      expect(enItems.get('gold-price-usd-oz:gold')?.value).toBe('2,650')
      expect(enItems.get('current-usd:stablecoins')?.value).toBe('$300B')
      expect(enItems.get('funding-rate-spread-pp:BTC')?.value).toBe('0.05 pp')
    }
  })

  it('图表出处：owner/sourceId/priceBasis/observedAt 出真实来源名，解析不到写来源没读到；同域混合缺态保留可用序列', async () => {
    const points = [{ at: '2026-12-25T00:00:00.000Z', value: 1 }, { at: '2026-12-26T00:00:00.000Z', value: 2 }]
    const base = revision()
    const btcInstrument = base.instruments[0]!
    const bothInstruments = revision({ instruments: [btcInstrument, { ...btcInstrument, instrument: 'eth' }] })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: bothInstruments, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [
        { key: 'btc-24h', state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', observedAt: at, points },
        { key: 'btc-7d', state: 'available', owner: 'market-watch', observedAt: at, priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot' }, points },
        { key: 'eth-24h', state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', observedAt: at, points },
        { key: 'eth-7d', state: 'missing', owner: 'market-watch', reasonCode: 'series-empty', points: [] },
        { key: 'funding-btc-7d', state: 'available', owner: 'derivatives', sourceId: 'binance-futures-positioning', observedAt: at, points },
        { key: 'funding-eth-7d', state: 'missing', owner: 'derivatives', reasonCode: 'derivatives-funding-empty', points: [] },
        { key: 'ust10-30d', state: 'available', owner: 'macro-research', sourceId: 'fred-rates-liquidity', observedAt: at, points },
        { key: 'dxy-7d', state: 'missing', owner: 'market-watch', reasonCode: 'dxy-empty', points: [] }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.charts.state).toBe('available')
    expect(view?.tape.state).toBe('available')
    if (view?.charts.state === 'available') {
      const btc = view.charts.price.find((entry) => entry.instrument === 'btc')
      const eth = view.charts.price.find((entry) => entry.instrument === 'eth')
      expect(btc?.ranges['24h'].sourceLabel).toBe('子鼠 · 行情 · 截至 08:00')
      expect(btc?.ranges['7d'].sourceLabel).toBe('子鼠 · 行情 · 截至 08:00')
      expect(eth?.ranges['24h'].sourceLabel).toBe('子鼠 · 行情 · 截至 08:00')
      expect(eth?.ranges['7d'].sourceLabel).toBe('来源没读到')
      const funding = view.charts.domains.find((domain) => domain.domain === 'funding')
      expect(funding?.state).toBe('missing')
      expect(funding?.series).toHaveLength(2)
      expect(funding?.series.map((entry) => entry.state)).toEqual(['available', 'missing'])
      expect(funding?.sourceLabel).toBe('戌狗 · 衍生品 · 截至 08:00')
      expect(view.charts.domains.find((domain) => domain.domain === 'ust10')?.sourceLabel).toBe('辰龙 · 利率 · 截至 08:00')
      expect(view.charts.domains.find((domain) => domain.domain === 'dxy')?.sourceLabel).toBe('来源没读到')
    }
    if (view?.tape.state === 'available') {
      expect(view.tape.sourceLabel).toBe('子鼠 · 行情 · 截至 08:00；辰龙 · 利率 · 截至 08:00')
    }
  })

  it('缺价 no-call：startPrice 缺失时读模型给 null，不补 0', async () => {
    const missing = JSON.parse(JSON.stringify(revision())) as RecordRevision
    const instrument = missing.instruments[0] as unknown as { startPrice?: number }
    delete instrument.startPrice
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: missing, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.calls[0]?.startPrice).toBeNull()
  })

  it('盘中异动：新在上、checked 来自监听、类别与原因可读', async () => {
    const review = (reviewId: string, triggeredAt: string) => ({
      reviewId, recordId: 'rec-1', version: 1, triggerKey: 'market-open.intraday-review',
      assetScope: 'btc' as const, analysisRunId: 'run-2', status: 'succeeded' as const,
      triggeredAt, createdAt: triggeredAt, completedAt: triggeredAt, dataCutoff: triggeredAt,
      anomalies: [], output: {
        schemaVersion: 1 as const,
        happened: { text: reviewId, readingRefs: ['f1'] },
        implication: { text: 'i', readingRefs: ['f2'] },
        standing: [{ instrument: 'btc' as const, value: 'holds' as const }],
        watchNext: { text: 'w' }
      }
    })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [{ recordId: 'rec-1', version: 1, instrument: 'btc' as const, horizon: '24h' as const, conditionIndex: 0, state: 'not-met' as const, checkedAt: at }], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 2, anomalies: [], reviews: [review('old', '2026-12-26T02:00:00.000Z'), review('new', '2026-12-26T06:00:00.000Z')], checked: true, lastCheckedAt: at, uncheckedCategories: ['news'] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.intraday.state).toBe('available')
    if (view?.intraday.state === 'available') {
      expect(view.intraday.checked).toBe(true)
      expect(view.intraday.lastCheckedAt).toBe(at)
      expect(view.intraday.uncheckedCategories).toEqual(['新闻'])
      expect(view.intraday.reviews.map((entry) => entry.reviewId)).toEqual(['new', 'old'])
    }
  })

  it('盘中异动：读口没给 checked 时，监听求值存在即视为查过', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [{ recordId: 'rec-1', version: 1, instrument: 'btc' as const, horizon: '24h' as const, conditionIndex: 0, state: 'not-met' as const, checkedAt: at }], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    if (view?.intraday.state === 'available') {
      expect(view.intraday.checked).toBe(true)
      expect(view.intraday.lastCheckedAt).toBe(at)
    }
  })

  it('缺失原因与出处：内部码换成读者句，fact 句柄换成冻结读数', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings: { asOf: at, domains: [{ domain: 'funding', state: 'unavailable', items: [] }] } }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [{ key: 'oi-btc-7d', state: 'missing', reasonCode: 'derivatives-oi-not-wired', points: [] }] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.mainline.links[0]?.sources).toEqual(['来源没读到'])
    expect(view?.calls[0]?.counterEvidence?.sources).toEqual(['来源没读到'])
    if (view?.readings.state === 'available') {
      expect(view.readings.domains[0]?.reasonText).toBe('这一次没读到')
      expect(view.readings.domains[0]?.reasonCode).toBeUndefined()
    }
    if (view?.charts.state === 'available') {
      expect(view.charts.domains[0]?.reasonText).toBe('这一版没接这个数据')
    }
    expect(view?.missingData.every((gap) => gap.reasonText !== undefined)).toBe(true)
  })

  it('读数类失效句用读者名；触发时标明读数值', async () => {
    const base = revision()
    const instrument = base.instruments[0]!
    const main = instrument.horizons[0]!
    const withReading = revision({
      instruments: [{
        ...instrument,
        horizons: [{
          ...main,
          invalidation: [{
            condition: { kind: 'reading-level', reading: { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' }, comparator: 'above', level: 80, windowEnd: expires },
            resolvedLevel: undefined,
            baseline: null
          }]
        }, ...instrument.horizons.slice(1)]
      }]
    })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({
        state: 'available', revision: withReading,
        invalidations: [{ recordId: 'rec-1', version: 1, instrument: 'btc' as const, horizon: '24h' as const, conditionIndex: 0, triggeredAt: at, confirmation: 'reading', observedAt: at, observedValue: 85, sourceId: 'sentiment' }],
        invalidationChecks: [], intradayReviews: []
      }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    const sentence = view?.calls[0]?.invalidation[0]?.sentence ?? ''
    expect(sentence).toContain('恐惧与贪婪指数')
    expect(sentence).toContain('每日确认')
    expect(sentence).not.toContain('sentiment')
    expect(sentence).not.toContain('fear-greed-index')
    expect(view?.calls[0]?.statusDetail).toMatchObject({ observedKind: 'reading', observedValue: 85, observedText: '读数 85' })
  })

  it('手动刷新运行态：读口给出 running 时 generating 为真且不可刷新', async () => {
    const today = await readRoosterToday(depsOf({
      listMarketOpenRecords: async () => ({ state: 'available', rows: [{ recordId: 'rec-1', version: 1, scheduledFor: at, publishedAt: at, manualRefresh: false, instrument: 'btc', direction: 'bearish', allocation: 'normal', status: 'pending-review' }] }),
      queryMarketOpenManualRefreshStatus: async () => ({ state: 'available', status: 'running' })
    }))
    expect(today).toMatchObject({ state: 'published', generating: true })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] }),
      queryMarketOpenManualRefreshStatus: async () => ({ state: 'available', status: 'running' })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.generating).toBe(true)
    expect(view?.canRefresh).toBe(false)
  })

  it('版本差异读不到：上一版读取失败时标 unavailable，不编差异', async () => {
    const current = revision({ version: 2 })
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 2, versions: [{ version: 1, publishedAt: at, manualRefresh: false }, { version: 2, publishedAt: at, manualRefresh: true }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: current, invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'unreadable', reasonCode: 'store-read-failed' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'missing' }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 2 })
    expect(view?.diff).toEqual({ unavailable: true, fromVersion: 1, toVersion: 2 })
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

  it('数字语义与来源标记：亿/万压缩、ETF 方向、稳定币/未平仓 24h、爆仓合计、资金费率不为 0、合成/代理、行情带日口径', async () => {
    const base = revision()
    const btc = base.instruments[0]!
    const eth = { ...btc, instrument: 'eth' as const }
    const pt = (at: string, value: number) => ({ at, value })
    const pts = [pt('2026-12-25T00:00:00.000Z', 1), pt('2026-12-26T00:00:00.000Z', 2)]
    const readings = {
      asOf: at,
      domains: [
        { domain: 'rates', state: 'available' as const, items: [
          { metric: 'us-10y-yield', subject: 'us-treasury', value: 4.99, unit: 'percent' },
          { metric: 'us-10y-yield-change-1d', subject: 'us-treasury', value: 9, unit: 'bp' },
          { metric: 'us-10y-real-yield', subject: 'us-treasury', value: 2.86, unit: 'percent' },
          { metric: 'us-10y-2y-term-spread', subject: 'us-treasury', value: 18, unit: 'bp' }
        ] },
        { domain: 'usd', state: 'available' as const, items: [
          { metric: 'dollar-index-level', subject: 'usd-index', value: 106.0088, unit: 'index-point' },
          { metric: 'dollar-index-return-24h', subject: 'usd-index', value: -0.10619, unit: 'percent' }
        ] },
        { domain: 'gold', state: 'available' as const, items: [
          { metric: 'gold-price-usd-oz', subject: 'gold', value: 3646.8, unit: 'USD/oz' },
          { metric: 'gold-return-24h', subject: 'gold', value: 0.04938, unit: 'percent' }
        ] },
        { domain: 'nasdaq', state: 'available' as const, items: [
          { metric: 'price-return-24h', subject: 'QQQUSDT', value: -0.076516, unit: 'percent' }
        ] },
        { domain: 'funding', state: 'available' as const, items: [
          { metric: 'funding-rate-percent', subject: 'BTC', value: 0.0019, unit: 'percent', observedAt: '2026-12-26T16:00:00.000Z' },
          { metric: 'open-interest-change-24h-pct', subject: 'BTC', value: 0.4, unit: 'percent' },
          { metric: 'open-interest-notional-usd', subject: 'BTC', value: 5762385867.8204, unit: 'USD' },
          { metric: 'funding-rate-percent', subject: 'ETH', value: 0.001894, unit: 'percent', observedAt: '2026-12-26T16:00:00.000Z' },
          { metric: 'open-interest-change-24h-pct', subject: 'ETH', value: -1, unit: 'percent' }
        ] },
        { domain: 'capital', state: 'available' as const, items: [
          { metric: 'etf-net-flow-usd', subject: 'BTC', value: 281700000, unit: 'USD' },
          { metric: 'etf-net-flow-usd', subject: 'ETH', value: 36400000, unit: 'USD' },
          { metric: 'change-1d-usd', subject: 'stablecoins', value: 561850309, unit: 'USD' },
          { metric: 'current-usd', subject: 'stablecoins', value: 278813189288, unit: 'USD' }
        ] },
        { domain: 'sentiment', state: 'available' as const, items: [
          { metric: 'fear-greed-index', subject: 'market', value: 14, unit: 'score' },
          { metric: 'fear-greed-band', subject: 'market', value: 'extreme-fear' },
          { metric: 'option-skew-risk-reversal-points', subject: 'market', value: 8.5, unit: 'points' },
          { metric: 'dvol-index', subject: 'BTC', value: 61.19, unit: 'index' }
        ] }
      ],
      facts: []
    }
    const charts = { asOf: at, series: [
      { key: 'btc-24h', state: 'available' as const, points: [pt('2026-12-26T00:00:00.000Z', 49907.12), pt(at, 49345.75)] },
      { key: 'btc-7d', state: 'available' as const, points: pts },
      { key: 'eth-24h', state: 'available' as const, points: [pt('2026-12-26T00:00:00.000Z', 1589.23), pt(at, 1579.52)] },
      { key: 'eth-7d', state: 'available' as const, points: pts },
      { key: 'ust10-30d', state: 'available' as const, points: [pt('2026-11-04T00:00:00.000Z', 4.9), pt('2026-12-17T00:00:00.000Z', 4.99)] },
      { key: 'ust10-real-30d', state: 'available' as const, points: [pt('2026-11-04T00:00:00.000Z', 2.8), pt('2026-12-17T00:00:00.000Z', 2.86)] },
      { key: 'ust10-spread-30d', state: 'available' as const, points: [pt('2026-11-04T00:00:00.000Z', 15), pt('2026-12-17T00:00:00.000Z', 18)] },
      { key: 'dxy-7d', state: 'available' as const, flags: { synthetic: true }, points: [pt('2026-12-20T00:15:00.000Z', 106.42), pt('2026-12-26T23:45:00.000Z', 106.0088)] },
      { key: 'gold-7d', state: 'available' as const, points: [pt('2026-12-20T00:05:00.000Z', 3663.53), pt('2026-12-26T23:55:00.000Z', 3646.8)] },
      { key: 'ndx-7d', state: 'available' as const, flags: { proxy: true }, points: [pt('2026-12-20T00:00:00.000Z', 680.3), pt(at, 679.07)] },
      { key: 'funding-btc-7d', state: 'available' as const, points: [pt('2026-12-26T08:00:00.000Z', 0.0089), pt('2026-12-26T16:00:00.000Z', 0.0019)] },
      { key: 'funding-eth-7d', state: 'available' as const, points: [pt('2026-12-26T08:00:00.000Z', -0.00065), pt('2026-12-26T16:00:00.000Z', 0.001894)] },
      { key: 'oi-btc-7d', state: 'available' as const, points: pts },
      { key: 'oi-eth-7d', state: 'available' as const, points: pts },
      { key: 'liquidation-btc-24h', state: 'available' as const, points: [pt('2026-12-26T01:00:00.000Z', 229546.23), pt('2026-12-26T21:00:00.000Z', 48308264.81)] },
      { key: 'liquidation-eth-24h', state: 'available' as const, points: [pt('2026-12-26T01:00:00.000Z', 23499.43), pt('2026-12-26T21:00:00.000Z', 17340731.49)] },
      { key: 'etf-btc-20d', state: 'available' as const, points: [pt('2026-12-23T00:00:00.000Z', 19800000), pt('2026-12-24T00:00:00.000Z', 281700000)] },
      { key: 'etf-eth-20d', state: 'available' as const, points: [pt('2026-12-23T00:00:00.000Z', -13700000), pt('2026-12-24T00:00:00.000Z', 36400000)] },
      { key: 'stablecoin-30d', state: 'available' as const, points: [pt('2026-12-24T00:00:00.000Z', 278251338979), pt('2026-12-25T00:00:00.000Z', 278813189288)] },
      { key: 'feargreed-30d', state: 'available' as const, points: [pt('2026-12-20T00:00:00.000Z', 13), pt('2026-12-21T00:00:00.000Z', 14)] },
      { key: 'skew-7d', state: 'available' as const, points: [pt('2026-12-25T20:00:00.000Z', 8.6), pt('2026-12-26T23:33:00.000Z', 8.5)] },
      { key: 'dvol-btc-7d', state: 'available' as const, points: [pt('2026-12-25T20:00:00.000Z', 60.2), pt('2026-12-26T23:33:00.000Z', 61.19)] }
    ] }
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision({ instruments: [btc, eth] }), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'available', readings }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision(depsOf(port), { recordId: 'rec-1', version: 1 })
    if (view === null) throw new Error('expected view')
    const chartView = view.charts
    const tape = view.tape
    const readingsView = view.readings
    if (chartView.state !== 'available' || tape.state !== 'available' || readingsView.state !== 'available') throw new Error('expected available')
    const series = (key: string) => chartView.domains.flatMap((domain) => domain.series).find((entry) => entry.key === key)
    expect(series('etf-btc-20d')).toMatchObject({ valueText: '净流入 $281.7M' })
    expect(series('etf-eth-20d')).toMatchObject({ valueText: '净流入 $36.4M' })
    expect(series('stablecoin-30d')).toMatchObject({ valueText: '24 小时 +$561.85M' })
    expect(series('oi-btc-7d')).toMatchObject({ valueText: '24 小时 +0.4%' })
    expect(series('oi-eth-7d')).toMatchObject({ valueText: '24 小时 −1%' })
    expect(series('liquidation-btc-24h')).toMatchObject({ valueText: '24 小时合计 $48.54M' })
    expect(series('liquidation-eth-24h')).toMatchObject({ valueText: '24 小时合计 $17.36M' })
    expect(series('funding-btc-7d')).toMatchObject({ valueText: '0.0019%' })
    expect(series('funding-eth-7d')).toMatchObject({ valueText: '0.0019%' })
    expect(series('feargreed-30d')).toMatchObject({ valueText: '14（极端恐惧）' })
    expect(series('skew-7d')).toMatchObject({ valueText: '8.5 波动点' })
    expect(series('dvol-btc-7d')).toMatchObject({ valueText: '61.2' })
    expect(series('ust10-30d')).toMatchObject({ valueText: '4.99%' })
    expect(series('ust10-real-30d')).toMatchObject({ label: '实际利率', valueText: '2.86%', state: 'available' })
    expect(series('ust10-spread-30d')).toMatchObject({ label: '期限利差', valueText: '18bp', state: 'available' })
    expect(series('gold-7d')).toMatchObject({ valueText: '3,646.8' })
    expect(series('dxy-7d')).toMatchObject({ valueText: '106.01', tag: '合成', flags: { synthetic: true } })
    expect(series('ndx-7d')).toMatchObject({ valueText: '679.07', tag: '代理', flags: { proxy: true } })
    const tile = (key: string) => tape.tiles.find((entry) => entry.key === key)
    expect(tile('ust10')).toMatchObject({ valueText: '4.99%', changeText: '+9bp', tone: 'up' })
    expect(tile('dxy')).toMatchObject({ valueText: '106.01', changeText: '−0.11%', tone: 'down', tag: '合成' })
    expect(tile('gold')).toMatchObject({ valueText: '3,646.8', changeText: '+0.05%', tone: 'up' })
    expect(tile('ndx')).toMatchObject({ valueText: '679.07', changeText: '−0.08%', tone: 'down', tag: '代理' })
    expect(tile('sol')).toMatchObject({ state: 'missing', valueText: '—' })
    expect(tile('total')).toMatchObject({ state: 'missing', valueText: '—' })
    expect(tile('dom')).toMatchObject({ state: 'missing', valueText: '—' })
    const items = new Map(readingsView.cards.flatMap((card) => card.items.map((item) => [item.key, item] as const)))
    expect(items.get('us-10y-real-yield:us-treasury')?.value).toBe('2.86%')
    expect(items.get('us-10y-2y-term-spread:us-treasury')?.value).toBe('18bp')
    expect(items.get('etf-net-flow-usd:BTC')?.value).toBe('净流入 $281.7M')
    expect(items.get('current-usd:stablecoins')?.value).toBe('$278.81B')
    expect(items.get('open-interest-notional-usd:BTC')?.value).toBe('$5.76B')
    expect(items.get('funding-rate-percent:BTC')?.value).toBe('0.0019%')
    const en = await readRoosterRevision({ ...depsOf(port), getLanguage: async () => 'en-US' }, { recordId: 'rec-1', version: 1 })
    if (en === null) throw new Error('expected en view')
    const enCharts = en.charts
    const enTape = en.tape
    const enReadings = en.readings
    if (enCharts.state !== 'available' || enTape.state !== 'available' || enReadings.state !== 'available') throw new Error('expected en available')
    const enSeries = (key: string) => enCharts.domains.flatMap((domain) => domain.series).find((entry) => entry.key === key)
    expect(enSeries('etf-btc-20d')).toMatchObject({ valueText: 'Net inflow $281.7M' })
    expect(enSeries('stablecoin-30d')).toMatchObject({ valueText: '24h +$561.85M' })
    expect(enSeries('dxy-7d')).toMatchObject({ tag: 'Synthetic' })
    expect(enSeries('ndx-7d')).toMatchObject({ tag: 'Proxy' })
    expect(enSeries('liquidation-btc-24h')).toMatchObject({ valueText: '24h total $48.54M' })
    expect(enSeries('feargreed-30d')).toMatchObject({ valueText: '14 (Extreme fear)' })
    expect(enSeries('skew-7d')).toMatchObject({ valueText: '8.5 vol points' })
    expect(enSeries('ust10-real-30d')).toMatchObject({ label: 'Real yield', valueText: '2.86%' })
    expect(enSeries('ust10-spread-30d')).toMatchObject({ label: 'Term spread', valueText: '18bp' })
    const enItems = new Map(enReadings.cards.flatMap((card) => card.items.map((item) => [item.key, item] as const)))
    expect(enItems.get('current-usd:stablecoins')?.value).toBe('$278.81B')
    expect(enItems.get('open-interest-notional-usd:BTC')?.value).toBe('$5.76B')
  })

  it('行情带 SOL：有 sol-24h 时给值、24h 变化（首尾差）、迷你走势与真实来源，不进跨资产域名', async () => {
    const view = await readRoosterRevision(depsOf({
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [
        { key: 'sol-24h', state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', observedAt: at, points: [{ at: '2026-12-25T00:00:00.000Z', value: 150 }, { at, value: 165 }] }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }), { recordId: 'rec-1', version: 1 })
    expect(view?.tape.state).toBe('available')
    if (view?.tape.state === 'available') {
      const sol = view.tape.tiles.find((entry) => entry.key === 'sol')
      expect(sol).toMatchObject({ label: 'SOL', valueText: '165', changeText: '+10%', tone: 'up', state: 'available' })
      expect(sol?.points).toHaveLength(2)
      expect(sol?.tag).toBeUndefined()
      expect(view.tape.sourceLabel).toContain('子鼠 · 行情 · 截至 08:00')
    }
    if (view?.charts.state === 'available') {
      expect(view.charts.domains.some((domain) => domain.domain === 'sol')).toBe(false)
    }
  })

  it('行情带加密总市值 / BTC 市占率：值、24h 变化（% / pp 由覆盖 ≥24h 的序列算）、来源真实、不进跨资产域名', async () => {
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [
        { key: 'total-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: at, points: [
          { at: '2026-12-25T00:00:00.000Z', value: 3_000_000_000_000 }, { at, value: 3_210_000_000_000 }
        ] },
        { key: 'dom-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: at, points: [
          { at: '2026-12-25T00:00:00.000Z', value: 55.0 }, { at, value: 55.4 }
        ] }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision(depsOf(port), { recordId: 'rec-1', version: 1 })
    expect(view?.tape.state).toBe('available')
    if (view?.tape.state === 'available') {
      const total = view.tape.tiles.find((entry) => entry.key === 'total')
      expect(total).toMatchObject({ label: '加密总市值', valueText: '$3.21T', changeText: '+7%', tone: 'up', state: 'available' })
      expect(total?.points).toHaveLength(2)
      expect(total?.tag).toBeUndefined()
      const dom = view.tape.tiles.find((entry) => entry.key === 'dom')
      expect(dom).toMatchObject({ label: 'BTC 市占率', valueText: '55.4%', changeText: '+0.4pp', tone: 'up', state: 'available' })
      expect(dom?.points).toHaveLength(2)
      expect(dom?.tag).toBeUndefined()
      expect(view.tape.sourceLabel).toContain('子鼠 · 行情 · 截至 08:00')
    }
    if (view?.charts.state === 'available') {
      expect(view.charts.domains.some((domain) => domain.domain === 'total' || domain.domain === 'dom')).toBe(false)
    }
  })

  it('总市值 / 市占率序列覆盖不足 24h：值照显示，24h 变化写 —（不拿短窗首尾差充）', async () => {
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: at, series: [
        { key: 'total-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: at, points: [
          { at: '2026-12-25T12:00:00.000Z', value: 3_000_000_000_000 }, { at, value: 3_210_000_000_000 }
        ] },
        { key: 'dom-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: at, points: [
          { at: '2026-12-25T12:00:00.000Z', value: 55.0 }, { at, value: 55.4 }
        ] }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision(depsOf(port), { recordId: 'rec-1', version: 1 })
    if (view?.tape.state !== 'available') throw new Error('expected available')
    expect(view.tape.tiles.find((entry) => entry.key === 'total')).toMatchObject({ valueText: '$3.21T', changeText: '—', tone: 'neutral' })
    expect(view.tape.tiles.find((entry) => entry.key === 'dom')).toMatchObject({ valueText: '55.4%', changeText: '—', tone: 'neutral' })
  })

  it('总市值 / 市占率：带 24h 基线点时，不对齐时间戳下覆盖满 24h 也能算出变化', async () => {
    const port: MarketOpenReadPortShape = {
      queryMarketOpenRecord: async () => ({ state: 'available', record: { recordId: 'rec-1', scheduledFor: at, latestPublishedVersion: 1, versions: [{ version: 1, publishedAt: at, manualRefresh: false }] } }),
      queryMarketOpenRevision: async () => ({ state: 'available', revision: revision(), invalidations: [], invalidationChecks: [], intradayReviews: [] }),
      queryMarketOpenPreviousRevision: async () => ({ state: 'none' }),
      queryMarketOpenReadings: async () => ({ state: 'missing' }),
      queryMarketOpenChartSeries: async () => ({ state: 'available', charts: { asOf: '2026-12-26T08:00:00.000Z', series: [
        { key: 'total-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: '2026-12-26T08:00:00.000Z',
          points: [
            { at: '2026-12-25T08:07:04.000Z', value: 3_000_000_000_000 },
            { at: '2026-12-26T07:57:04.000Z', value: 3_210_000_000_000 }
          ],
          changeBaseline: { at: '2026-12-25T07:57:04.000Z', value: 3_000_000_000_000 } },
        { key: 'dom-24h', state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: '2026-12-26T08:00:00.000Z',
          points: [
            { at: '2026-12-25T08:07:04.000Z', value: 55.0 },
            { at: '2026-12-26T07:57:04.000Z', value: 55.4 }
          ],
          changeBaseline: { at: '2026-12-25T07:57:04.000Z', value: 55.0 } }
      ] } }),
      queryMarketOpenIntradayReviews: async () => ({ state: 'available', count: 0, anomalies: [], reviews: [] })
    }
    const view = await readRoosterRevision(depsOf(port), { recordId: 'rec-1', version: 1 })
    if (view?.tape.state !== 'available') throw new Error('expected available')
    expect(view.tape.tiles.find((entry) => entry.key === 'total')).toMatchObject({ valueText: '$3.21T', changeText: '+7%', tone: 'up' })
    expect(view.tape.tiles.find((entry) => entry.key === 'dom')).toMatchObject({ valueText: '55.4%', changeText: '+0.4pp', tone: 'up' })
  })

  it('工作记录时间线：带 timeline 的新冻结版本五步用真实时刻（数据三步共用 dataCutoff、定调 startedAt、发布 publishedAt）', async () => {
    const timeline = {
      schemaVersion: 1 as const,
      queuedAt: '2026-12-25T23:59:50.000Z',
      startedAt: '2026-12-26T00:00:24.000Z',
      snapshotFrozenAt: '2026-12-25T23:59:55.000Z',
      validatedAt: '2026-12-26T00:02:09.000Z',
      publishedAt: '2026-12-26T00:02:09.000Z',
      completedAt: '2026-12-26T00:02:09.000Z'
    }
    const view = await readRoosterRevision(depsOf(revisionPortOf(revision({
      timeline, dataCutoff: '2026-12-26T00:00:00.000Z'
    }))), { recordId: 'rec-1', version: 1 })
    expect(view?.meeting.state).toBe('available')
    if (view?.meeting.state !== 'available') return
    expect(view.meeting.steps.map((step) => step.status)).toEqual(['snapshot', 'snapshot', 'snapshot', 'runStart', 'published'])
    expect(view.meeting.steps.map((step) => step.at)).toEqual([
      '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z',
      '2026-12-26T00:00:24.000Z', '2026-12-26T00:02:09.000Z'
    ])
    expect(view.meeting.steps.map((step) => step.label)).toEqual(['隔夜盘面', '今日日程', '各腿证据', '定调', '发布留档'])
    expect(view.meeting.steps.map((step) => step.detail)).toEqual([
      '取自本版冻结快照', '取自本版冻结快照', '取自本版冻结快照', '模型运行开始', '实际发布时刻'
    ])
    const text = view.meeting.steps.map((step) => `${step.at ?? ''} ${step.status} ${step.label} ${step.detail}`).join('\n')
    for (const forbidden of ['07:40', '07:45', '07:50', '07:55', '完成']) expect(text).not.toContain(forbidden)
  })

  it('工作记录时间线：startedAt 为空 → 定调「未记录」而非完成；其余步照常显示', async () => {
    const view = await readRoosterRevision(depsOf(revisionPortOf(revision({
      dataCutoff: '2026-12-26T00:00:00.000Z',
      timeline: {
        schemaVersion: 1 as const,
        queuedAt: '2026-12-25T23:59:50.000Z',
        startedAt: null,
        snapshotFrozenAt: '2026-12-25T23:59:55.000Z',
        validatedAt: '2026-12-26T00:02:09.000Z',
        publishedAt: '2026-12-26T00:02:09.000Z',
        completedAt: '2026-12-26T00:02:09.000Z'
      }
    }))), { recordId: 'rec-1', version: 1 })
    if (view?.meeting.state !== 'available') throw new Error('expected available')
    expect(view.meeting.steps[3]).toMatchObject({ at: null, status: 'notRecorded', label: '定调', detail: '没有这条真实记录' })
    expect(view.meeting.steps[0]?.status).toBe('snapshot')
    expect(view.meeting.steps[4]).toMatchObject({ at: '2026-12-26T00:02:09.000Z', status: 'published' })
  })

  it('工作记录时间线：dataCutoff 缺失 → 数据三步「未记录」，定调与发布照常显示', async () => {
    const view = await readRoosterRevision(depsOf(revisionPortOf(revision({
      dataCutoff: 'not-a-time',
      timeline: {
        schemaVersion: 1 as const,
        queuedAt: '2026-12-25T23:59:50.000Z',
        startedAt: '2026-12-26T00:00:24.000Z',
        snapshotFrozenAt: '2026-12-25T23:59:55.000Z',
        validatedAt: '2026-12-26T00:02:09.000Z',
        publishedAt: '2026-12-26T00:02:09.000Z',
        completedAt: '2026-12-26T00:02:09.000Z'
      }
    }))), { recordId: 'rec-1', version: 1 })
    if (view?.meeting.state !== 'available') throw new Error('expected available')
    for (const index of [0, 1, 2]) {
      expect(view.meeting.steps[index]).toMatchObject({ at: null, status: 'notRecorded', detail: '没有这条真实记录' })
    }
    expect(view.meeting.steps[3]).toMatchObject({ status: 'runStart', detail: '模型运行开始' })
    expect(view.meeting.steps[4]).toMatchObject({ status: 'published', detail: '实际发布时刻' })
  })

  it('工作记录时间线：旧版冻结记录无 timeline → 保持空态，不编时间线', async () => {
    const view = await readRoosterRevision(depsOf(revisionPortOf(revision())), { recordId: 'rec-1', version: 1 })
    expect(view?.meeting).toEqual({ state: 'empty' })
  })

  it('工作记录时间线：timeline 形状读不了 → unavailable + 原因族，不显示为空态', async () => {
    const bad = JSON.parse(JSON.stringify({ ...revision(), timeline: { schemaVersion: 2 } })) as RecordRevision
    const view = await readRoosterRevision(depsOf(revisionPortOf(bad)), { recordId: 'rec-1', version: 1 })
    expect(view?.meeting).toEqual({ state: 'unavailable', reasonCode: 'timeline-unavailable', reasonText: '这一次没读到' })
  })

  it('工作记录时间线英文：步骤名与说明走英文键，状态仍是固定枚举', async () => {
    const view = await readRoosterRevision({
      ...depsOf(revisionPortOf(revision({
        dataCutoff: '2026-12-26T00:00:00.000Z',
        timeline: {
          schemaVersion: 1 as const,
          queuedAt: '2026-12-25T23:59:50.000Z',
          startedAt: '2026-12-26T00:00:24.000Z',
          snapshotFrozenAt: '2026-12-25T23:59:55.000Z',
          validatedAt: '2026-12-26T00:02:09.000Z',
          publishedAt: '2026-12-26T00:02:09.000Z',
          completedAt: '2026-12-26T00:02:09.000Z'
        }
      }))),
      getLanguage: async () => 'en-US'
    }, { recordId: 'rec-1', version: 1 })
    if (view?.meeting.state !== 'available') throw new Error('expected available')
    expect(view.meeting.steps.map((step) => step.label)).toEqual(['Overnight tape', 'Today’s calendar', 'Evidence by leg', 'The call', 'Publish & record'])
    expect(view.meeting.steps[0]?.detail).toBe('taken from this version’s frozen snapshot')
    expect(view.meeting.steps.map((step) => step.status)).toEqual(['snapshot', 'snapshot', 'snapshot', 'runStart', 'published'])

    const missing = await readRoosterRevision({
      ...depsOf(revisionPortOf(revision({
        dataCutoff: 'not-a-time',
        timeline: {
          schemaVersion: 1 as const,
          queuedAt: '2026-12-25T23:59:50.000Z',
          startedAt: null,
          snapshotFrozenAt: '2026-12-25T23:59:55.000Z',
          validatedAt: '2026-12-26T00:02:09.000Z',
          publishedAt: '',
          completedAt: '2026-12-26T00:02:09.000Z'
        }
      }))),
      getLanguage: async () => 'en-US'
    }, { recordId: 'rec-1', version: 1 })
    if (missing?.meeting.state !== 'available') throw new Error('expected available')
    expect(missing.meeting.steps.map((step) => step.detail)).toEqual([
      'No real record for this step', 'No real record for this step', 'No real record for this step',
      'No real record for this step', 'No real record for this step'
    ])
  })
})
