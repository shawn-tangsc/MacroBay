import { describe, expect, it } from 'vitest'

import type { MarketAnalysisContextAvailable } from '../../../contracts/marketAnalysisContracts'
import type { IntelligenceItem } from '@capabilities/intelligence'
import type { NewsSentimentRecord } from '@capabilities/intelligence'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { appendTriggeredNewsFact, triggeredNewsForFreeze } from './analysisTriggeredNewsFact'

const asOf = '2026-11-16T09:07:42.000Z'

const item: IntelligenceItem = {
  itemId: 'item-rss:guid:614afcd7',
  primaryRawRecordId: 'raw-1',
  canonicalDedupeKey: 'dedupe-1',
  sourceId: 'coindesk-rss',
  eventType: 'news',
  title: 'JPMorgan and DBS complete cross-border payment trial',
  summary: 'The banks said the tokenised deposit pilot has no direct market impact.',
  url: 'https://www.coindesk.com/x',
  sourceCategory: 'news',
  sourceTrust: 'high',
  publishedAt: '2026-11-16T08:46:00.000Z',
  detectedAt: '2026-11-16T08:47:00.000Z',
  severityHint: 'info',
  timelineStatus: 'evaluated',
  normalizerVersion: 'v1'
}

const verdict: NewsSentimentRecord = {
  itemId: item.itemId,
  sourceId: 'coindesk-rss',
  publishedAt: '2026-11-16T08:46:00.000Z',
  scoredAt: '2026-11-16T09:07:50.718Z',
  polarity: 'bearish',
  strength: 3,
  confidence: 80,
  symbols: ['BTC'],
  reasonCode: 'etf-outflow',
  evidenceQuote: 'cross-border payment pilot with no direct crypto impact',
  engine: 'model',
  caveats: []
}

const context: MarketAnalysisContextAvailable = {
  state: 'available', eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, profileId: 'crypto-market-analysis-v1',
  facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], domainAccess: []
} as never

function queryReturning(overrides: Record<string, unknown> = {}, refOverrides: Record<string, unknown> = {}) {
  return {
    getEvidenceExcerpt: async () => ({
      schemaVersion: 1, queryId: 'q', queryType: 'evidence-excerpt', asOf, confidence: 0.8, caveats: [], sourceCoverage: [],
      evidenceRefs: [{
        evidenceRefId: 'news:item-rss:guid:614afcd7', itemId: item.itemId, sourceId: 'coindesk-rss',
        excerptHash: 'hash-1', visibleAt: '2026-11-16T08:47:00.000Z', publishedAt: '2026-11-16T08:46:00.000Z',
        detectedAt: '2026-11-16T08:47:00.000Z', occurredAt: '2026-11-16T08:46:00.000Z', computedAt: null, ...refOverrides
      }],
      data: { evidenceRef: { evidenceRefId: 'news:item-rss:guid:614afcd7' }, title: item.title, excerpt: 'body', sourceUrl: item.url, ...overrides }
    })
  } as unknown as Pick<MarketIntelligencePublicQueryService, 'getEvidenceExcerpt'>
}

describe('触发项作为强制事实进快照（R37 §1）', () => {
  it('标题 + 源摘录，指标与窗口舆情同一个 metric，指针指向它', async () => {
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error(`expected appended, got ${outcome.state}`)
    const fact = outcome.context.facts.find(candidate => candidate.factId === `triggered-news:${item.itemId}`)!
    // 同一个 metric 是设计的一部分：变化记录只比非舆情事实，所以它永远不会被当成「市场数据变了」。
    expect(fact.metric).toBe('news-sentiment')
    expect(fact.domain).toBe('sentiment')
    expect(fact.subject).toBe('BTC')
    expect(fact.value).toContain(item.title)
    expect(fact.value).toContain(verdict.evidenceQuote!)
    expect(fact.observedAt).toBe(verdict.scoredAt)
    expect(fact.evidenceRefId).toBe('news:item-rss:guid:614afcd7')
    expect(outcome.context.evidenceRefs.map(ref => ref.evidenceRefId)).toContain('news:item-rss:guid:614afcd7')
    expect(outcome.trigger).toEqual({
      source: 'intelligence-item', itemId: item.itemId,
      factId: `triggered-news:${item.itemId}`, evidenceRefId: 'news:item-rss:guid:614afcd7'
    })
    // 不带正文、不带摘要：事实里只有「判定 + 标题 + 摘录」。
    expect(JSON.stringify(fact)).not.toContain('tokenised deposit pilot has no direct market impact')
  })

  it('没有标的时 subject 留空，让焦点降级为只查引用', async () => {
    // 回落成 'market' 会让 strict 模式要求正文出现这个英文词：中文结论永远满足不了，
    // 手动解读一条无标的新闻（那条 JPMorgan）就会「点了必失败」。
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict: { ...verdict, symbols: [] }, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error('expected appended')
    const fact = outcome.context.facts[0]!
    expect(fact.subject).toBe('')
    expect(fact.subjectLabel).toBe(item.title)
  })

  it('摘录与标题相同只写一遍（规则引擎的摘录就是标题截断）', async () => {
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict: { ...verdict, evidenceQuote: item.title }, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error('expected appended')
    const value = outcome.context.facts[0]!.value as string
    expect(value.split(item.title).length - 1).toBe(1)
  })

  it('摘录不合格只退到标题，不丢这条事实', async () => {
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict: { ...verdict, evidenceQuote: '[REDACTED] quote' }, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error('expected appended')
    const value = outcome.context.facts[0]!.value as string
    expect(value).toContain(item.title)
    expect(value).not.toContain('[REDACTED]')
  })

  it('报具名原因：条目不在 → item-missing', async () => {
    // 2026-12-02：原来只有一个笼统的 detail，现场分不清是哪一步。四种原因各自一条。
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [], verdict, query: queryReturning()
    })
    expect(outcome).toEqual({ state: 'unavailable', detail: 'item-missing' })
  })

  it('报具名原因：判定不在 → verdict-missing', async () => {
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict: undefined, query: queryReturning()
    })
    expect(outcome).toEqual({ state: 'unavailable', detail: 'verdict-missing' })
  })

  it('报具名原因：这条在 asOf 时还不可见 → triggered-item-not-yet-visible，不与摘录问题混成一个码', async () => {
    // 2026-12-07：`visibleAt > asOf` 原来混在 `excerpt-missing` 里，于是「时刻不对」（可被一次更晚的
    // 运行治好）和「摘录真的取不到」（要换数据）看起来一模一样。前者必须是它自己的码，否则
    // 这次那两条 `permanent` 永远读不出是「冻结用了一个早于新闻的时刻」。
    const late = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict,
      query: queryReturning({}, { visibleAt: '2026-11-16T10:00:00.000Z' })
    })
    expect(late).toEqual({ state: 'unavailable', detail: 'triggered-item-not-yet-visible' })
    // 发布时间晚于 asOf 同理：那是「还没发生」，不是「取不到」。
    const futurePublished = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict,
      query: queryReturning({}, { publishedAt: '2026-11-16T10:00:00.000Z' })
    })
    expect(futurePublished).toEqual({ state: 'unavailable', detail: 'triggered-item-not-yet-visible' })
  })

  it('报具名原因：摘录取不到（读失败、引用对不上）→ excerpt-missing', async () => {
    const unreadable = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict,
      query: { getEvidenceExcerpt: async () => { throw new Error('read-failed') } } as never
    })
    expect(unreadable).toEqual({ state: 'unavailable', detail: 'excerpt-missing' })
    const mismatched = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict,
      query: queryReturning({ evidenceRef: { evidenceRefId: 'news:other' } })
    })
    expect(mismatched).toEqual({ state: 'unavailable', detail: 'excerpt-missing' })
  })

  it('置信问不到就不写这个键：不是 0，也不是 50（用户 2026-12-08「不许填假数」）', async () => {
    // 本机小模型按口径不问置信；旧链那条缺省填的 50 必须消失。
    const withoutConfidence = { ...verdict } as Record<string, unknown>
    delete withoutConfidence.confidence
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict: withoutConfidence as never, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error('expected appended')
    const fact = outcome.context.facts[0] as Record<string, unknown>
    // 断言**键不存在**：写 0 等于「完全不可信」，写 50 是编数。
    expect('confidence' in fact).toBe(false)
    // 给模型读的那段值文本里也不出现 confidence 那一段。
    expect(String(fact.value)).not.toContain('confidence')
    expect(String(fact.value)).toContain('strength')
  })

  it('有置信就照旧写入并可读', async () => {
    const outcome = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict, query: queryReturning()
    })
    if (outcome.state !== 'appended') throw new Error('expected appended')
    const fact = outcome.context.facts[0] as Record<string, unknown>
    expect(fact.confidence).toBeCloseTo(0.8, 5)
    expect(String(fact.value)).toContain('confidence 80%')
  })

  it('报具名原因：摘录不能用（脱敏占位、空标题）→ excerpt-unsafe', async () => {
    const redacted = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict, query: queryReturning({ title: '[REDACTED]' })
    })
    expect(redacted).toEqual({ state: 'unavailable', detail: 'excerpt-unsafe' })
    const blank = await appendTriggeredNewsFact(context, {
      itemId: item.itemId, items: [item], verdict, query: queryReturning({ title: '   ' })
    })
    expect(blank).toEqual({ state: 'unavailable', detail: 'excerpt-unsafe' })
  })

  it('失败码形状不变，只在尾部带上具名原因', async () => {
    // 界面侧按 includes('news-trigger-evidence-missing') 匹配，所以外层一定要原样保留。
    await expect(triggeredNewsForFreeze(context, {
      triggeredItemId: item.itemId, items: [], verdict, query: queryReturning()
    })).rejects.toThrow('analysis-missing-evidence:news-trigger-evidence-missing:item-missing')
  })
})
