import { describe, expect, it } from 'vitest'

import { createNewsBodyUrlFailuresStore, NEWS_BODY_URL_BACKOFF_FAILURES } from '@capabilities/intelligence'
import { createNewsSentimentEnrichmentService } from './newsSentimentEnrichmentService'
import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'

/**
 * 坏链接按 URL 退避（用户 2026-12-10 采集层第②件）：同一地址连续失败 ≥3 次就不再请求。
 * 与「这条新闻补过几次」分开：那个是两次就停，这个是三次才停，粒度是地址不是条目。
 */
const now = () => '2026-12-10T12:00:00.000Z'
const item = (extra: Record<string, unknown> = {}) => ({
  itemId: 'item-a', sourceId: 'coindesk-rss', title: 't', url: 'https://x.test/a',
  publishedAt: '2026-12-10T11:30:00.000Z', summary: '', ...extra
})

describe('坏链接按 URL 退避', () => {
  it('stops requesting after three consecutive failures on the same url', async () => {
    const urlFailures = createNewsBodyUrlFailuresStore(':memory:')
    const store = createNewsSentimentSqliteStore(':memory:')
    let fetches = 0
    const enrich = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [item()] as never },
      store,
      fetchArticle: (async () => { fetches += 1; return { status: 500, bodyText: '' } }) as never,
      now
    })
    // 直接灌三次失败（模拟前三轮）
    for (let index = 0; index < NEWS_BODY_URL_BACKOFF_FAILURES; index += 1) urlFailures.recordFailure('https://x.test/a', 'fetch-failed:500', now())
    const withBackoff = createNewsSentimentEnrichmentService({
      pipeline: { listItems: () => [item()] as never },
      store,
      fetchArticle: (async () => { fetches += 1; return { status: 500, bodyText: '' } }) as never,
      now,
      urlFailures
    })
    await withBackoff.enrichItems({ itemIds: ['item-a'] })
    // 第 4 次：一次请求都不发，落 url-backoff。
    expect(fetches).toBe(0)
    expect(store.getDocument('item-a')?.failureCode).toBe('url-backoff')
  })

  it('clears the counter after one success, and keeps urls independent', () => {
    const urlFailures = createNewsBodyUrlFailuresStore(':memory:')
    for (let index = 0; index < 2; index += 1) urlFailures.recordFailure('https://x.test/a', 'fetch-failed:403', now())
    expect(urlFailures.shouldSkip('https://x.test/a')).toBe(false)
    urlFailures.recordSuccess('https://x.test/a')
    expect(urlFailures.stateOf('https://x.test/a')).toMatchObject({ consecutiveFailures: 0 })
    // 另一个 URL 不受影响：它自己从头计数。
    expect(urlFailures.stateOf('https://x.test/b')).toBeUndefined()
    expect(urlFailures.shouldSkip('https://x.test/b')).toBe(false)
  })
})
