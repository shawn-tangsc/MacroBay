import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'
import { createNewsSentimentEnrichmentService } from './newsSentimentEnrichmentService'

function xArticleItem(overrides: Record<string, unknown> = {}) {
  return {
    itemId: 'item-x:article:1001',
    sourceId: 'x-articles',
    title: '@official · X Article title',
    summary: 'preview text',
    url: 'https://x.com/official/status/2001',
    publishedAt: '2026-12-23T05:00:00.000Z',
    ...overrides
  } as never
}

function xArticleStatusJson(statusId: string, articleId: string): string {
  return JSON.stringify({
    code: 200,
    status: {
      type: 'status',
      id: statusId,
      url: `https://x.com/official/status/${statusId}`,
      created_at: '2026-12-23T05:00:00.000Z',
      lang: 'en',
      author: { id: '100', screen_name: 'official', name: 'Official' },
      article: {
        id: articleId,
        title: 'X Article title',
        preview_text: 'preview text',
        created_at: '2026-12-23T05:00:00.000Z',
        content: {
          blocks: [
            { key: 'b1', type: 'header-two', text: 'Heading', entityRanges: [] },
            { key: 'b2', type: 'unstyled', text: 'The official announcement explains the new listing and the applicable trading rules. '.repeat(4), entityRanges: [] }
          ],
          entityMap: []
        }
      }
    }
  })
}

describe('newsSentimentEnrichmentService · x-articles structured branch', () => {
  it('fetches the status detail JSON (not the x.com page), stores structured body with 8000 limit path', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const fetchArticle = vi.fn(async (url: string) => ({
      status: 200,
      bodyText: xArticleStatusJson('2001', '1001')
    }))
    const service = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [xArticleItem()] },
      store,
      fetchArticle,
      xArticlesApiBaseUrl: 'https://api.fxtwitter.com/2',
      now: () => '2026-12-23T12:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-x:article:1001'] })
    expect(result).toMatchObject({ processed: 1, available: 1, skipped: 0 })
    expect(fetchArticle).toHaveBeenCalledTimes(1)
    const fetchedUrl = String(fetchArticle.mock.calls[0]?.[0])
    expect(fetchedUrl).toBe('https://api.fxtwitter.com/2/status/2001')
    expect(fetchedUrl).not.toContain('x.com/')
    expect(fetchedUrl).not.toContain('lang=')
    const document = store.getDocument('item-x:article:1001')
    expect(document).toMatchObject({
      state: 'available',
      extractPath: 'structured',
      bodySource: 'article'
    })
    expect(document?.bodyText).toContain('Heading')
    expect(document?.bodyText).toContain('The official announcement explains the new listing')
  })

  it('records an HTTP failure against the API detail URL instead of scraping the page', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const fetchArticle = vi.fn(async (_url: string) => ({ status: 404, bodyText: '{}' }))
    const service = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [xArticleItem({ summary: '' })] },
      store,
      fetchArticle,
      xArticlesApiBaseUrl: 'https://api.fxtwitter.com/2',
      now: () => '2026-12-23T12:00:00.000Z'
    })

    const result = await service.enrichItems({ itemIds: ['item-x:article:1001'] })
    expect(result.failed).toBe(1)
    expect(String(fetchArticle.mock.calls[0]?.[0])).toBe('https://api.fxtwitter.com/2/status/2001')
    expect(store.getDocument('item-x:article:1001')).toMatchObject({
      state: 'failed',
      failureCode: 'fetch-failed:404'
    })
  })
})
