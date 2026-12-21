import { describe, expect, it } from 'vitest'

import {
  dailyPulseFailureOf,
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps,
  projectTimelineRow,
  type DailyPulseReadDeps,
  type IntelligenceTimelineServicePort,
  type LatestConclusionReadDeps
} from './intelligenceReadHandlers'

const AS_OF = '2026-12-10T12:00:00.000Z'

function timelineService(): IntelligenceTimelineServicePort {
  const workspaceRow = {
    rowId: 'row-internal', clusterId: 'cluster-internal', match: { score: 1 },
    identityKind: 'item', itemId: 'item-1', sourceId: 'coindesk-rss', sourceName: 'CoinDesk',
    sourceGroup: 'mainstream-news', eventType: 'news', title: 'ETF outflow', detectedAt: AS_OF,
    symbols: [], alertStatus: 'timeline-only'
  }
  const eventItem = {
    event: {
      id: 'evt-1', sourceId: 'coindesk-rss', sourceType: 'news', title: 'ETF outflow',
      publishedAt: AS_OF, detectedAt: AS_OF, category: 'news', symbols: ['BTC'], assets: ['BTC'],
      sourceTrust: 'high', marketWideCritical: true
    },
    alertStatus: 'notify'
  }
  return {
    getWorkspaceTimeline: async () => [workspaceRow as never],
    getTimeline: async () => ({ items: [eventItem as never], filter: 'all' as const, updatedAt: AS_OF })
  }
}

describe('intelligence 读工具：get_intelligence_timeline', () => {
  it('workspace 视图投影掉内部行键/匹配结构/簇 id，itemId 保留', async () => {
    const result = await handleGetIntelligenceTimelineWithDeps({ view: 'workspace' }, { service: timelineService() }) as {
      state: string; items: Array<Record<string, unknown>>; caveats: string[]
    }
    expect(result.state).toBe('available')
    expect(result.caveats).toEqual([])
    expect(result.items[0]).toMatchObject({ itemId: 'item-1', title: 'ETF outflow' })
    expect(result.items[0]).not.toHaveProperty('rowId')
    expect(result.items[0]).not.toHaveProperty('clusterId')
    expect(result.items[0]).not.toHaveProperty('match')
  })

  it('timeline 视图投影事件条目，scope 作为过滤句柄传入', async () => {
    let seen: unknown
    const service: IntelligenceTimelineServicePort = {
      ...timelineService(),
      getTimeline: async (query) => {
        seen = query
        return { items: [{ event: {
          id: 'evt-1', sourceId: 'coindesk-rss', sourceType: 'news', title: 'ETF outflow',
          summary: 'outflow', url: 'https://example.com/a', publishedAt: AS_OF, detectedAt: AS_OF,
          category: 'news', symbols: ['BTC'], assets: ['BTC'], sourceTrust: 'high',
          impact: { direction: 'bearish', strength: 3, confidence: 70 }
        }, match: {
          eventId: 'evt-1', relevance: 'active-spot-exposure',
          matchedSymbols: ['BTC'], matchedAssets: ['BTC'], matchReasons: []
        }, alertStatus: 'notify' }], filter: 'all' as const, updatedAt: AS_OF }
      }
    }
    const result = await handleGetIntelligenceTimelineWithDeps({ view: 'timeline', limit: 10, filters: { scope: 'active-exposure' } }, { service }) as {
      state: string; items: Array<Record<string, unknown>>
    }
    expect(seen).toEqual({ filter: 'active-exposure', limit: 10 })
    expect(result.items[0]).toMatchObject({
      eventId: 'evt-1', title: 'ETF outflow', summary: 'outflow', alertStatus: 'notify', impact: { direction: 'bearish' }
    })
    expect(result.items[0]).not.toHaveProperty('summary2')
  })

  it('空页给 empty，不补默认事件', async () => {
    const service: IntelligenceTimelineServicePort = {
      getWorkspaceTimeline: async () => [],
      getTimeline: async () => ({ items: [], filter: 'all' as const, updatedAt: AS_OF })
    }
    await expect(handleGetIntelligenceTimelineWithDeps({}, { service })).resolves.toEqual({
      state: 'empty', items: [], caveats: []
    })
  })
})

describe('intelligence 读工具：get_daily_pulse', () => {
  function deps(overrides: Partial<DailyPulseReadDeps> = {}): DailyPulseReadDeps {
    return {
      publicQueryService: {
        queryFearGreedSnapshot: async () => ({ state: 'unavailable', failureCode: 'x' } as never),
        queryFundingRateHistory: async () => ({ state: 'unavailable', failureCode: 'x' } as never),
        queryCapitalConditionsSnapshot: async () => ({ state: 'unavailable', failureCode: 'x' } as never)
      },
      newsSentiment: {
        query: {
          query: async () => ({
            state: 'available' as const,
            items: [{ polarity: 'bearish' as const }, { polarity: 'bullish' as const }, { polarity: 'bearish' as const }]
          })
        }
      },
      sourceDeclarations: () => [],
      ...overrides
    }
  }

  it('按行给状态与具名原因码，舆情计数进 news，缺源开关记 caveat', async () => {
    const result = await handleGetDailyPulseWithDeps({ asOf: AS_OF }, deps()) as {
      state: string; readings: Array<Record<string, unknown>>; news: Record<string, unknown>; caveats: string[]
    }
    expect(result.state).toBe('unavailable')
    expect(result.readings).toHaveLength(6)
    expect(result.readings.every(row => row.state === 'unavailable')).toBe(true)
    expect(result.readings.find(row => row.id === 'fear-greed')).toMatchObject({
      reason: 'fear-greed-read-failed', source: 'fear-greed-index'
    })
    expect(result.readings.find(row => row.id === 'stablecoin')).toMatchObject({
      reason: 'stablecoin-read-failed', source: 'stablecoin-supply'
    })
    expect(result.news).toEqual({ state: 'available', counts: { bearish: 2, bullish: 1, mixed: 0, neutral: 0 }, itemCount: 3 })
    expect(result.caveats).toEqual(expect.arrayContaining(['reading-gap', 'source-switches-unknown']))
    expect(result.caveats).not.toContain('news-unavailable')
  })

  it('缺新闻查询时 news=unavailable 与 news-unavailable', async () => {
    const result = await handleGetDailyPulseWithDeps({ asOf: AS_OF }, deps({ newsSentiment: {} })) as {
      news: Record<string, unknown>; caveats: string[]
    }
    expect(result.news).toEqual({ state: 'unavailable' })
    expect(result.caveats).toContain('news-unavailable')
  })

  it('非法 asOf 抛 daily-pulse-invalid-as-of', async () => {
    await expect(handleGetDailyPulseWithDeps({ asOf: 'not-a-time' }, deps())).rejects.toThrow('daily-pulse-invalid-as-of')
  })

  it('把笼统 query-failed 换成逐行具名码，capital-gate 原样保留', () => {
    expect(dailyPulseFailureOf({ id: 'funding-eth', reason: 'query-failed' })).toEqual({
      code: 'funding-rate-read-failed', source: 'funding-rate-history'
    })
    expect(dailyPulseFailureOf({ id: 'etf-btc', reason: 'etf-unavailable' })).toEqual({
      code: 'etf-read-failed', source: 'etf-flows'
    })
    expect(dailyPulseFailureOf({ id: 'etf-btc', reason: 'capital-gate' })).toEqual({
      code: 'capital-gate', source: 'capital-conditions'
    })
    expect(dailyPulseFailureOf({ id: 'fear-greed' })).toBeUndefined()
  })
})

describe('intelligence 读工具：get_latest_conclusion', () => {
  function repository(): LatestConclusionReadDeps['repository'] {
    return {
      listTimeline: () => ({
        items: [
          { occurredAt: '2026-12-10T13:00:00.000Z', summaryRef: 's-future', status: 'published', kind: 'analysis' },
          {
            occurredAt: '2026-12-10T10:00:00.000Z', summaryRef: 's-1', status: 'published', kind: 'analysis',
            direction: 'bearish'
          }
        ]
      }),
      getSummary: (summaryId) => summaryId === 's-1' ? {
        id: 's-1',
        createdAt: '2026-12-10T10:00:00.000Z',
        eventAssessment: 'legacy assessment',
        conclusion: {
          direction: 'bearish', summary: '短期偏空', change: 'ETF 转净流出', conditions: ['ETF 继续流出']
        },
        counterEvidence: [{ statement: '资金费率仍正', evidenceRefId: 'e1' }],
        directions: [{ horizon: 'short', direction: 'bearish', confidence: 'medium', rationale: '流出加速' }]
      } : undefined,
      listPredictions: (summaryId) => summaryId === 's-1' ? [
        { asset: 'BTC', horizonEnd: '2026-12-11T10:00:00.000Z', invalidation: 'ETF 恢复净流入' }
      ] : []
    }
  }

  it('取 asOf 之前最新一条已发布结论，逐项带出摘要与预测', async () => {
    const result = await handleGetLatestConclusionWithDeps({ asOf: AS_OF }, { repository: repository() }) as Record<string, unknown>
    expect(result).toMatchObject({
      state: 'available',
      asOf: AS_OF,
      summaryId: 's-1',
      direction: 'bearish',
      summary: '短期偏空',
      change: 'ETF 转净流出',
      conditions: ['ETF 继续流出'],
      invalidations: [{ asset: 'BTC', horizonEnd: '2026-12-11T10:00:00.000Z', text: 'ETF 恢复净流入' }],
      counterEvidence: [{ statement: '资金费率仍正', evidenceRefId: 'e1' }],
      directions: [{ horizon: 'short', direction: 'bearish', confidence: 'medium', rationale: '流出加速' }],
      caveats: []
    })
  })

  it('没有已发布条目与摘要缺失分别给空态 caveat', async () => {
    const empty = await handleGetLatestConclusionWithDeps({ asOf: '2026-12-10T09:00:00.000Z' }, {
      repository: { ...repository(), listTimeline: () => ({ items: [] }) }
    })
    expect(empty).toEqual({ state: 'empty', asOf: '2026-12-10T09:00:00.000Z', caveats: ['no-published-conclusion'] })
    const missing = await handleGetLatestConclusionWithDeps({ asOf: AS_OF }, {
      repository: { ...repository(), getSummary: () => undefined }
    })
    expect(missing).toEqual({ state: 'empty', asOf: AS_OF, caveats: ['summary-not-found'] })
  })

  it('旧结论没有结构化 conclusion 时标 legacy-conclusion，并用事件评估兜底', async () => {
    const result = await handleGetLatestConclusionWithDeps({ asOf: AS_OF }, {
      repository: {
        ...repository(),
        getSummary: () => ({
          id: 's-1', createdAt: AS_OF, eventAssessment: 'legacy assessment',
          counterEvidence: [], directions: []
        })
      }
    }) as Record<string, unknown>
    expect(result).toMatchObject({
      state: 'available', direction: 'bearish', summary: 'legacy assessment', caveats: ['legacy-conclusion']
    })
  })
})

describe('projectTimelineRow', () => {
  it('只去掉内部字段，不改值', () => {
    const projected = projectTimelineRow({
      rowId: 'r', clusterId: 'c', match: { x: 1 }, itemId: 'i', title: 't'
    } as never)
    expect(projected).toEqual({ itemId: 'i', title: 't' })
  })
})
