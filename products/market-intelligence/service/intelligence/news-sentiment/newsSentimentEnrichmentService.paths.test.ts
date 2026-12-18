import { describe, expect, it } from 'vitest'

import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'
import { createNewsSentimentEnrichmentService } from './newsSentimentEnrichmentService'
import { setNewsSentimentLogSink } from '@capabilities/intelligence'

/**
 * 补正文的三条路（2026-12-10 用户：「尽量保证都能抓到」）。
 *
 * ① 这条新闻自己的 url → `body_source='article'`；
 * ② 抓不到 → 按标题搜同一件事的其它报道（一次运行最多 1 次）→ `'search-result'`；
 * ③ 仍不行 → 列表摘要当最小事实（明确标「非全文」）→ `'list-summary'`；
 * 三条都不行 → 具名失败码。
 * 另外：每条只有两次机会（入库一次、评分前一次），试满就不再撞。
 */
const now = () => '2026-12-10T10:00:00.000Z'
const item = (extra: Record<string, unknown> = {}) => ({
  itemId: 'item-a', sourceId: 'coindesk-rss', title: 'BTC 跌破 9 万', url: 'https://x.test/a',
  publishedAt: '2026-12-10T09:30:00.000Z', summary: '', ...extra
})

function service(options: {
  items?: unknown[]
  fetchArticle?: () => Promise<{ status: number; bodyText: string }>
  searchArticle?: (input: { title: string }) => Promise<string | undefined>
  store?: ReturnType<typeof createNewsSentimentSqliteStore>
}) {
  const store = options.store ?? createNewsSentimentSqliteStore(':memory:')
  return {
    store,
    service: createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => (options.items ?? [item()]) as never },
      store,
      fetchArticle: (options.fetchArticle ?? (async () => ({ status: 200, bodyText: `<div class="document-body"><p>${'正文'.repeat(120)}</p></div>` }))) as never,
      now,
      ...(options.searchArticle === undefined ? {} : { searchArticle: options.searchArticle })
    })
  }
}

describe('补正文的三条路', () => {
  it('marks a fetched original page as article', async () => {
    const { service: enrich, store } = service({})
    await enrich.enrichItems({ itemIds: ['item-a'] })
    expect(store.getDocument('item-a')).toMatchObject({ bodySource: 'article', state: 'available' })
  })

  it('falls back to a searched report when the original page fails', async () => {
    const { service: enrich, store } = service({
      fetchArticle: async () => ({ status: 403, bodyText: '' }),
      searchArticle: async () => '另一家媒体的报道正文'.repeat(20)
    })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    expect(store.getDocument('item-a')).toMatchObject({ bodySource: 'search-result', state: 'available' })
  })

  it('falls back to the list summary and marks it as not the full text', async () => {
    const { service: enrich, store } = service({
      items: [item({ summary: '据 CoinDesk 报道，BTC 跌破 9 万美元。' })],
      fetchArticle: async () => ({ status: 500, bodyText: '' })
    })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    expect(store.getDocument('item-a')).toMatchObject({ bodySource: 'list-summary', state: 'too-short' })
  })

  it('records a named failure code when all three paths fail', async () => {
    const { service: enrich, store } = service({
      items: [item({ summary: '' })],
      fetchArticle: async () => ({ status: 403, bodyText: '' })
    })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    const document = store.getDocument('item-a')
    expect(document?.state).toBe('failed')
    expect(document?.failureCode).toContain('403')
  })

  it('logs the per-source success line once per local day, even on a zero-item day', async () => {
    // 用户 2026-12-10：每天一行、0 条也打；同一天再跑不再打。走平台日志口（sink），不是裸 console。
    const lines: string[] = []
    setNewsSentimentLogSink((_level, marker, fields) => { lines.push(`${marker} ${JSON.stringify(fields)}`) })
    try {
      const { service: enrich } = service({})
      await enrich.enrichItems({ itemIds: ['item-a'] })
      await enrich.enrichItems({ itemIds: ['item-a'] })
      expect(lines.filter(line => line.includes('mi.news-sentiment.body-success'))).toHaveLength(1)
    } finally {
      setNewsSentimentLogSink(undefined)
    }
    const empty: string[] = []
    setNewsSentimentLogSink((_level, marker, fields) => { empty.push(`${marker} ${JSON.stringify(fields)}`) })
    try {
      const { service: enrichEmpty } = service({ items: [] })
      await enrichEmpty.enrichItems({})
      expect(empty.filter(line => line.includes('mi.news-sentiment.body-success'))).toHaveLength(1)
    } finally {
      setNewsSentimentLogSink(undefined)
    }
  })

  it('uses one UTC day key for both sides — no empty report from a timezone mismatch', async () => {
    // 2026-12-11 的真 bug：本地日 vs UTC ISO 前 10 位跨零点必然对不上 → sources: []。
    // 现在两边都走 utcDayKey，这条钉住「同一 UTC 日内的条目一定进分母」。
    const lines: string[] = []
    setNewsSentimentLogSink((_level, marker, fields) => {
      if (marker === 'mi.news-sentiment.body-success') lines.push(JSON.stringify(fields))
    })
    try {
      const { service: enrich } = service({})
      await enrich.enrichItems({ itemIds: ['item-a'] })
      expect(lines).toHaveLength(1)
      const payload = JSON.parse(lines[0]!) as { date: string; sources: { sourceId: string; total: number }[] }
      expect(payload.date).toBe('2026-12-10')
      expect(payload.sources.length).toBeGreaterThan(0)
      expect(payload.sources[0]!.total).toBeGreaterThanOrEqual(1)
    } finally {
      setNewsSentimentLogSink(undefined)
    }
  })

  it('counts two items of the same UTC day, and ignores the previous UTC day', async () => {
    const lines: string[] = []
    setNewsSentimentLogSink((_level, marker, fields) => {
      if (marker === 'mi.news-sentiment.body-success') lines.push(JSON.stringify(fields))
    })
    try {
      const { service: enrich } = service({
        items: [
          item({ itemId: 'a', url: 'https://x.test/a', publishedAt: '2026-12-10T01:00:00.000Z' }),
          item({ itemId: 'b', url: 'https://x.test/b', publishedAt: '2026-12-10T23:30:00.000Z' }),
          // 前一 UTC 日：不进今天的分母。
          item({ itemId: 'c', url: 'https://x.test/c', publishedAt: '2026-12-09T23:30:00.000Z' })
        ]
      })
      await enrich.enrichItems({ itemIds: ['a', 'b', 'c'] })
      const payload = JSON.parse(lines[0]!) as { sources: { total: number }[] }
      expect(payload.sources[0]!.total).toBe(2)
    } finally {
      setNewsSentimentLogSink(undefined)
    }
  })

  it('marks the structured path when the source has its own content endpoint', async () => {
    // 广场帖：网页地址 → 自家内容口取 bodyTextOnly，这条算 structured。
    const { service: enrich, store } = service({
      items: [item({ sourceId: 'binance-square-news', url: 'https://www.binance.com/en/square/post/394508215661144' })]
    })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    expect(store.getDocument('item-a')?.extractPath).toBe('structured')
  })

  it('marks the generic path for a plain news page', async () => {
    const { service: enrich, store } = service({})
    await enrich.enrichItems({ itemIds: ['item-a'] })
    expect(store.getDocument('item-a')?.extractPath).toBe('generic')
  })

  it('searches at most once per run, even when several items need it', async () => {
    // 一次运行最多 1 次搜索（用户/Chief 2026-12-10）：第二条新闻不再搜，走列表摘要或失败。
    let searches = 0
    const items = [item({ itemId: 'a', url: 'https://x.test/a', summary: '' }), item({ itemId: 'b', url: 'https://x.test/b', summary: '' })]
    const { service: enrich } = service({
      items,
      fetchArticle: async () => ({ status: 403, bodyText: '' }),
      searchArticle: async () => { searches += 1; return undefined }
    })
    await enrich.enrichItems({ itemIds: ['a', 'b'] })
    expect(searches).toBe(1)
  })

  it('stops after two attempts — no third try on the same broken link', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const { service: enrich } = service({ store, fetchArticle: async () => ({ status: 500, bodyText: '' }) })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    await enrich.enrichItems({ itemIds: ['item-a'] })
    const result = await enrich.enrichItems({ itemIds: ['item-a'] })
    // 第三次不再抓：既不计可用，也不重复失败（已经被次数上限挡住）。
    expect(result.available).toBe(0)
    expect(store.getDocument('item-a')?.bodyAttempts).toBeGreaterThanOrEqual(2)
  })
})
