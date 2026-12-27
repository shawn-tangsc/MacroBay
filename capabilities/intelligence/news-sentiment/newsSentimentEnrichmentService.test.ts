import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'
import { createNewsSentimentEnrichmentService } from './newsSentimentEnrichmentService'

function item(overrides: Record<string, unknown>) {
  return {
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    title: 'U.S. Clarity Act failure gives Asia an edge',
    summary: 'Apex Group CEO Peter Hughes warned about the Clarity Act.',
    url: 'https://www.coindesk.com/policy/2026/10/24/clarity-act',
    publishedAt: '2026-10-24T12:00:00.000Z',
    detectedAt: '2026-10-24T12:01:00.000Z',
    language: 'en',
    ...overrides
  } as never
}

const HTML = `<div class="document-body"><p>${'The U.S. risks losing digital asset business to faster-moving jurisdictions in Asia. '.repeat(5)}</p></div>`

describe('newsSentimentEnrichmentService', () => {
  it('fetches and stores the body for every body source, including Binance CMS', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const binanceJson = JSON.stringify({ data: { body: JSON.stringify({ node: 'root', child: [
      { node: 'element', tag: 'p', child: [{ node: 'text', text: 'Binance will remove PTB, AA, OWL, DORA, ELIZAOS and MEMES. '.repeat(4) }] }
    ] }) } })
    const fetchArticle = vi.fn(async (url: string) => ({ status: 200, bodyText: url.includes('/bapi/') ? binanceJson : HTML }))
    const service = createNewsSentimentEnrichmentService({
      pipeline: {
        listItems: () => [
          item({}),
          item({ itemId: 'item-b', sourceId: 'binance-announcements', url: 'https://www.binance.com/en/support/announcement/detail/abc123' })
        ]
      },
      store,
      fetchArticle,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-a', 'item-b'] })
    expect(result).toMatchObject({ processed: 2, available: 2, skipped: 0 })
    expect(fetchArticle).toHaveBeenCalledTimes(2)
    expect(store.getDocument('item-a')?.state).toBe('available')
    expect(store.getDocument('item-b')?.state).toBe('available')
    expect(String(fetchArticle.mock.calls[1]?.[0])).toContain('articleCode=abc123')
  })

  it('uses the cleaned BlockBeats list payload as the body without fetching the article page or loading images', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const fetchArticle = vi.fn(async () => ({ status: 200, bodyText: HTML }))
    const summary = 'BlockBeats 快讯正文。'.repeat(20)
    const service = createNewsSentimentEnrichmentService({
      pipeline: {
        listItems: () => [
          item({ itemId: 'item-bb', sourceId: 'blockbeats-newsflash', title: 'BlockBeats 标题', summary, url: 'https://www.theblockbeats.info/news/1' }),
          item({ itemId: 'item-bb-empty', sourceId: 'blockbeats-newsflash', title: '只有标题', summary: '', url: 'https://www.theblockbeats.info/news/2' })
        ]
      },
      store, fetchArticle, now: () => '2026-12-27T10:00:00.000Z'
    })
    const result = await service.enrichItems({ itemIds: ['item-bb', 'item-bb-empty'] })
    expect(fetchArticle).not.toHaveBeenCalled()
    expect(result).toMatchObject({ processed: 2, available: 1, failed: 1 })
    expect(store.getDocument('item-bb')).toMatchObject({
      sourceId: 'blockbeats-newsflash', bodyText: summary, bodySource: 'list-summary', state: 'available'
    })
    expect(store.getDocument('item-bb-empty')).toMatchObject({ state: 'failed', failureCode: 'list-content-missing' })
  })

  it('fetches press-release bodies for the Fed and CFTC sources too', async () => {
    // 用户 2026-11-26：Fed 的条目只拿到标题与摘要。这两家是普通 HTML 新闻稿页，抓得下来，
    // 所以它们在 NEWS_SENTIMENT_BODY_SOURCE_IDS 里；从白名单里拿掉任何一个，这里就会变成 skipped。
    const store = createNewsSentimentSqliteStore(':memory:')
    const fedHtml = `<div id="article"><p>${'The Federal Reserve Board and the Consumer Financial Protection Bureau today announced the dollar thresholds. '.repeat(3)}</p></div>`
    const cftcHtml = `<p>${'WASHINGTON — The Commodity Futures Trading Commission issued a staff advisory on crypto assets. '.repeat(3)}</p>`
    const fetchArticle = vi.fn(async (url: string) => ({
      status: 200,
      bodyText: url.includes('federalreserve') ? fedHtml : cftcHtml
    }))
    const service = createNewsSentimentEnrichmentService({
      pipeline: {
        listItems: () => [
          item({ itemId: 'item-fed', sourceId: 'federal-reserve-rss', url: 'https://www.federalreserve.gov/newsevents/pressreleases/bcreg20261125b.htm' }),
          item({ itemId: 'item-cftc', sourceId: 'cftc-rss', url: 'https://www.cftc.gov/PressRoom/PressReleases/9331-26' })
        ]
      },
      store,
      fetchArticle,
      now: () => '2026-11-26T03:30:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-fed', 'item-cftc'] })
    expect(result).toMatchObject({ processed: 2, available: 2, skipped: 0 })
    expect(store.getDocument('item-fed')?.state).toBe('available')
    expect(store.getDocument('item-cftc')?.state).toBe('available')
  })

  it('records an HTTP failure without throwing the batch', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const service = createNewsSentimentEnrichmentService({
      // 没有摘要可兜底：三条路都不通才会落 failed（有摘要时会退到 list-summary，见 paths 用例）。
      pipeline: { listItems: () => [item({ summary: '' })] },
      store,
      fetchArticle: async () => ({ status: 403, bodyText: 'denied' }),
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-a'] })
    expect(result.failed).toBe(1)
    expect(store.getDocument('item-a')).toMatchObject({ state: 'failed', failureCode: 'fetch-failed:403' })
  })

  it('does not refetch a document extracted with the current version', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertDocument({
      itemId: 'item-a',
      sourceId: 'coindesk-rss',
      url: 'https://www.coindesk.com/x',
      fetchedAt: '2026-10-24T12:30:00.000Z',
      bodyText: 'body',
      bodyChars: 4,
      state: 'available'
    })
    const fetchArticle = vi.fn()
    const service = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [item({})] },
      store,
      fetchArticle,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-a'] })
    expect(result.skipped).toBe(1)
    expect(fetchArticle).not.toHaveBeenCalled()
  })

  it('marks a short extraction as too-short', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const service = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [item({})] },
      store,
      fetchArticle: async () => ({ status: 200, bodyText: '<div class="document-body"><p>Too short.</p></div>' }),
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-a'] })
    expect(result.tooShort).toBe(1)
    expect(store.getDocument('item-a')?.state).toBe('too-short')
  })

  it('不点名条数时一轮把候选全做：200 条不再被 20 截断（用户 2026-12-13 撤按轮次额度）', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const fetchArticle = vi.fn(async () => ({ status: 200, bodyText: HTML }))
    const items = Array.from({ length: 200 }, (_, index) => item({
      itemId: `item-bulk-${index}`,
      url: `https://www.coindesk.com/policy/2026/10/24/bulk-${index}`
    }))
    const service = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => items },
      store,
      fetchArticle,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.enrichItems({})
    // 旧默认是 `newsBudgetLimits().enrichPerRun`（20）；把它加回去这条就红。
    expect(result.processed).toBe(200)
    expect(fetchArticle).toHaveBeenCalledTimes(200)
    expect(store.getDocument('item-bulk-199')?.state).toBe('available')
  })
})
