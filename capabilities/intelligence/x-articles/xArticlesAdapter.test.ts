import { describe, expect, it } from 'vitest'

import type { IntelligenceSourceConfig } from '@capabilities/data-sources'

import { getIntelligenceAdapter } from '../adapters/adapterRegistry'
import { createXArticlesAdapter } from './xArticlesAdapter'

const NOW = new Date('2026-12-23T12:00:00.000Z')

function configWith(accounts: readonly Record<string, unknown>[], overrides: Record<string, unknown> = {}): IntelligenceSourceConfig {
  return {
    sourceId: 'x-articles',
    sourceName: 'X',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    executionMode: 'polling',
    enabled: true,
    category: 'mainstream-news',
    trustLevel: 'medium',
    language: 'en',
    collectionPreset: 'balanced',
    desiredRuntimeState: 'polling',
    parserStrategy: 'x-articles-v1',
    noisePolicy: 'balanced',
    scopePolicy: 'watchlist-priority',
    rawArchiveEnabled: true,
    retentionMode: 'balanced',
    autoReplayAfterParserUpgrade: true,
    adapterConfig: {
      apiBaseUrl: 'https://api.fxtwitter.com/2',
      accounts,
      maxAgeDays: 2,
      maxArticlesPerPoll: 10,
      maxAccountsPerPoll: 20,
      maxRequestsPerRound: 30,
      ...overrides
    }
  } as IntelligenceSourceConfig
}

function listBody(rows: readonly Record<string, unknown>[]): string {
  return JSON.stringify({ code: 200, results: rows, cursor: { top: 't', bottom: 'b' } })
}

function listRow(input: {
  statusId: string
  articleId: string
  title: string
  createdAt: string
  screenName?: string
}): Record<string, unknown> {
  return {
    type: 'status',
    id: input.statusId,
    url: `https://x.com/${input.screenName ?? 'official'}/status/${input.statusId}`,
    created_at: input.createdAt,
    created_timestamp: Math.floor(Date.parse(input.createdAt) / 1000),
    lang: 'en',
    text: `https://x.com/i/article/${input.articleId}`,
    author: { id: '100', screen_name: input.screenName ?? 'official', name: 'Official' },
    article: {
      id: input.articleId,
      title: input.title,
      preview_text: `preview ${input.articleId}`,
      created_at: input.createdAt,
      content: { blocks: [], entityMap: [] }
    }
  }
}

function detailBody(input: { statusId: string; articleId: string; title: string; createdAt: string; screenName?: string; body?: string }): string {
  return JSON.stringify({
    code: 200,
    status: {
      type: 'status',
      id: input.statusId,
      url: `https://x.com/${input.screenName ?? 'official'}/status/${input.statusId}`,
      created_at: input.createdAt,
      lang: 'en',
      author: { id: '100', screen_name: input.screenName ?? 'official', name: 'Official' },
      article: {
        id: input.articleId,
        title: input.title,
        preview_text: `preview ${input.articleId}`,
        created_at: input.createdAt,
        content: {
          blocks: [
            { key: 'b1', type: 'unstyled', text: input.body ?? `Article body for ${input.articleId}. `.repeat(8), entityRanges: [] }
          ],
          entityMap: []
        }
      }
    }
  })
}

function fakeFetch(routes: (url: string) => string) {
  const calls: string[] = []
  return {
    calls,
    fetchText: async (url: string) => {
      calls.push(url)
      return routes(url)
    }
  }
}

describe('xArticlesAdapter', () => {
  it('lists accounts, dedupes by article id, fetches details newest first, and never calls x.com pages or lang', async () => {
    const accounts = [{ restId: '3178231', handle: 'dotey' }, { restId: '783214', handle: 'other' }]
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/profile/id:3178231/articles')) {
        return listBody([
          listRow({ statusId: '2001', articleId: '1001', title: 'Article A', createdAt: '2026-12-23T05:00:00.000Z' }),
          listRow({ statusId: '2002', articleId: '1002', title: 'Article B', createdAt: '2026-12-23T04:00:00.000Z' })
        ])
      }
      if (url.endsWith('/profile/id:783214/articles')) {
        return listBody([
          // 同篇长文被另一条帖子引用：只出一篇。
          listRow({ statusId: '2003', articleId: '1001', title: 'Article A', createdAt: '2026-12-23T05:00:00.000Z', screenName: 'other' }),
          listRow({ statusId: '2004', articleId: '1003', title: 'Article C', createdAt: '2026-12-23T06:00:00.000Z' })
        ])
      }
      const match = /\/2\/status\/(\d+)$/.exec(url)
      if (match) {
        const statusId = match[1]!
        const articleId = statusId === '2004' ? '1003' : statusId === '2001' ? '1001' : '1002'
        const createdAt = articleId === '1003' ? '2026-12-23T06:00:00.000Z' : articleId === '1001' ? '2026-12-23T05:00:00.000Z' : '2026-12-23T04:00:00.000Z'
        const title = articleId === '1003' ? 'Article C' : articleId === '1001' ? 'Article A' : 'Article B'
        return detailBody({ statusId, articleId, title, createdAt })
      }
      throw new Error(`unexpected url: ${url}`)
    })
    const logs: string[] = []
    const adapter = createXArticlesAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    const records = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })

    expect(records.map((record) => record.sourceDedupeKey)).toEqual([
      'x:article:1003',
      'x:article:1001',
      'x:article:1002'
    ])
    expect(records).toHaveLength(3)
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:3178231/articles',
      'https://api.fxtwitter.com/2/profile/id:783214/articles',
      'https://api.fxtwitter.com/2/status/2004',
      'https://api.fxtwitter.com/2/status/2001',
      'https://api.fxtwitter.com/2/status/2002'
    ])
    expect(calls.every((url) => !url.includes('lang=') && !url.startsWith('https://x.com/'))).toBe(true)
    expect(logs).toEqual([])
    const parsed = adapter.parseRawRecord({
      config: configWith(accounts),
      rawRecord: { ...records[1]! }
    })
    expect(parsed.title).toBe('@official · Article A')
    expect(parsed.sourceUrl).toBe('https://x.com/official/status/2001')
    expect(parsed.bodyText).toContain('Article body for 1001')
  })

  it('skips already-known dedupe keys before fetching details and can drain the next unseen article', async () => {
    const accounts = [{ restId: '3178231' }]
    const rows = [
      listRow({ statusId: '2001', articleId: '1001', title: 'Old A', createdAt: '2026-12-23T05:00:00.000Z' }),
      listRow({ statusId: '2002', articleId: '1002', title: 'New B', createdAt: '2026-12-23T06:00:00.000Z' })
    ]
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/articles')) return listBody(rows)
      const statusId = /\/status\/(\d+)$/.exec(url)![1]!
      const articleId = statusId === '2001' ? '1001' : statusId === '2002' ? '1002' : '1003'
      const createdAt = articleId === '1001'
        ? '2026-12-23T05:00:00.000Z'
        : articleId === '1002' ? '2026-12-23T06:00:00.000Z' : '2026-12-23T07:00:00.000Z'
      const title = articleId === '1001' ? 'Old A' : articleId === '1002' ? 'New B' : 'New C'
      return detailBody({ statusId, articleId, title, createdAt })
    })
    const adapter = createXArticlesAdapter({ now: () => NOW, log: () => undefined })
    const first = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(first.map((record) => record.sourceDedupeKey)).toEqual(['x:article:1002', 'x:article:1001'])

    calls.length = 0
    const second = await adapter.collect({
      config: configWith(accounts),
      runId: 'run-2',
      fetchText,
      isKnownDuplicate: (key) => key === 'x:article:1001' || key === 'x:article:1002'
    })
    expect(second).toEqual([])
    expect(calls).toEqual(['https://api.fxtwitter.com/2/profile/id:3178231/articles'])

    // 第三轮出现新文章：已知的两篇不再取详情。
    rows.push(listRow({ statusId: '2003', articleId: '1003', title: 'New C', createdAt: '2026-12-23T07:00:00.000Z' }))
    calls.length = 0
    const third = await adapter.collect({
      config: configWith(accounts),
      runId: 'run-3',
      fetchText,
      isKnownDuplicate: (key) => key === 'x:article:1001' || key === 'x:article:1002'
    })
    expect(third.map((record) => record.sourceDedupeKey)).toEqual(['x:article:1003'])
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:3178231/articles',
      'https://api.fxtwitter.com/2/status/2003'
    ])
  })

  it('caps accounts at 20 and details at 10 so one round never exceeds 30 requests', async () => {
    const accounts = Array.from({ length: 25 }, (_, index) => ({ restId: String(3000 + index) }))
    const { calls, fetchText } = fakeFetch((url) => {
      const listMatch = /\/profile\/id:(\d+)\/articles$/.exec(url)
      if (listMatch) {
        const index = Number(listMatch[1]) - 3000
        const hour = String(10 + (index % 10)).padStart(2, '0')
        const minute = String(index % 60).padStart(2, '0')
        return listBody([listRow({
          statusId: String(90000 + index),
          articleId: String(80000 + index),
          title: `A${index}`,
          createdAt: `2026-12-23T${hour}:${minute}:00.000Z`
        })])
      }
      const statusId = /\/status\/(\d+)$/.exec(url)![1]!
      const index = Number(statusId) - 90000
      return detailBody({
        statusId,
        articleId: String(80000 + index),
        title: `A${index}`,
        createdAt: '2026-12-23T10:00:00.000Z'
      })
    })
    const adapter = createXArticlesAdapter({ now: () => NOW, log: () => undefined })
    const records = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(calls).toHaveLength(30)
    expect(calls.filter((url) => url.endsWith('/articles'))).toHaveLength(20)
    expect(calls.filter((url) => /\/status\/\d+$/.test(url))).toHaveLength(10)
    expect(records).toHaveLength(10)
    expect(calls.some((url) => url.includes('id:3020/'))).toBe(false)
  })

  it('returns partialFailure with the failed account id while still collecting the other accounts', async () => {
    const accounts = [{ restId: '3178231' }, { restId: '783214' }]
    const logs: string[] = []
    const { fetchText } = fakeFetch((url) => {
      if (url.includes('id:3178231')) throw new Error('HTTP 404 while fetching x-articles.')
      if (url.endsWith('/articles')) {
        return listBody([listRow({ statusId: '2001', articleId: '1001', title: 'Article A', createdAt: '2026-12-23T05:00:00.000Z' })])
      }
      return detailBody({ statusId: '2001', articleId: '1001', title: 'Article A', createdAt: '2026-12-23T05:00:00.000Z' })
    })
    const adapter = createXArticlesAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    const outcome = await adapter.collectDetailed!({ config: configWith(accounts), runId: 'run-1', fetchText })
    const records = outcome.records
    expect(records.map((record) => record.sourceDedupeKey)).toEqual(['x:article:1001'])
    expect(outcome.partialFailure).toMatchObject({ failedCount: 1, total: 3 })
    expect(outcome.partialFailure?.message).toContain('account 3178231')
    expect(outcome.partialFailure?.message).toContain('HTTP 404')
    expect(logs.map((line) => JSON.parse(line).marker)).toEqual(['mi.x-articles.account-failed'])
    expect(logs[0]).toContain('"restId":"3178231"')
  })

  it('reads the API base URL from adapterConfig instead of a hardcoded host', async () => {
    const accounts = [{ restId: '3178231' }]
    const { calls, fetchText } = fakeFetch(() => listBody([]))
    const adapter = createXArticlesAdapter({ now: () => NOW, log: () => undefined })
    const config = configWith(accounts, { apiBaseUrl: 'https://reader.example.test/x-api/2' })
    await adapter.collect({ config, runId: 'run-1', fetchText })
    expect(calls).toEqual(['https://reader.example.test/x-api/2/profile/id:3178231/articles'])

    const missing = configWith(accounts, { apiBaseUrl: undefined })
    await expect(adapter.collect({ config: missing, runId: 'run-2', fetchText }))
      .rejects.toThrow('apiBaseUrl is not configured')
  })

  it('fails the round when every account fails, and reports an empty whitelist without any request', async () => {
    const { calls, fetchText } = fakeFetch(() => {
      throw new Error('HTTP 404 while fetching x-articles.')
    })
    const logs: string[] = []
    const adapter = createXArticlesAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    await expect(adapter.collect({
      config: configWith([{ restId: '3178231' }]),
      runId: 'run-1',
      fetchText
    })).rejects.toThrow('failed for every account')
    expect(calls).toHaveLength(1)
    expect(logs.map((line) => JSON.parse(line).marker)).toEqual(['mi.x-articles.account-failed'])

    const empty = fakeFetch(() => { throw new Error('must not be called') })
    await expect(adapter.collect({ config: configWith([]), runId: 'run-1', fetchText: empty.fetchText }))
      .rejects.toThrow('account whitelist is empty')
    expect(empty.calls).toEqual([])
  })

  it('aborts the round on 429/5xx and does not hit later accounts or articles', async () => {
    const logs: string[] = []
    for (const status of [429, 503]) {
      const accounts = [{ restId: '3178231' }, { restId: '783214' }]
      const { calls, fetchText } = fakeFetch((url) => {
        if (url.includes('id:3178231')) throw new Error(`HTTP ${status} while fetching x-articles.`)
        return listBody([])
      })
      const adapter = createXArticlesAdapter({ now: () => NOW, log: (line) => logs.push(line) })
      await expect(adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText }))
        .rejects.toThrow(`aborted: HTTP ${status}`)
      expect(calls).toEqual(['https://api.fxtwitter.com/2/profile/id:3178231/articles'])
      expect(logs.some((line) => JSON.parse(line).marker === 'mi.x-articles.round-aborted')).toBe(true)
    }
  })

  it('stops further detail fetches on a 5xx detail failure, keeps earlier records, and does not fake empty', async () => {
    const accounts = [{ restId: '3178231' }]
    const rows = [
      listRow({ statusId: '2001', articleId: '1001', title: 'First', createdAt: '2026-12-23T07:00:00.000Z' }),
      listRow({ statusId: '2002', articleId: '1002', title: 'Second', createdAt: '2026-12-23T06:00:00.000Z' }),
      listRow({ statusId: '2003', articleId: '1003', title: 'Third', createdAt: '2026-12-23T05:00:00.000Z' })
    ]
    const logs: string[] = []
    const { calls, fetchText } = fakeFetch((url) => {
      if (url.endsWith('/articles')) return listBody(rows)
      if (url.endsWith('/status/2001')) {
        return detailBody({ statusId: '2001', articleId: '1001', title: 'First', createdAt: '2026-12-23T07:00:00.000Z' })
      }
      if (url.endsWith('/status/2002')) throw new Error('HTTP 500 while fetching x-articles.')
      return detailBody({ statusId: '2003', articleId: '1003', title: 'Third', createdAt: '2026-12-23T05:00:00.000Z' })
    })
    const adapter = createXArticlesAdapter({ now: () => NOW, log: (line) => logs.push(line) })
    const records = await adapter.collect({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(records.map((record) => record.sourceDedupeKey)).toEqual(['x:article:1001'])
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:3178231/articles',
      'https://api.fxtwitter.com/2/status/2001',
      'https://api.fxtwitter.com/2/status/2002'
    ])
    expect(logs.some((line) => JSON.parse(line).marker === 'mi.x-articles.round-aborted')).toBe(true)
  })

  it('marks a clean no-new-articles round as emptyIsNormal, while a real error still rejects', async () => {
    const accounts = [{ restId: '3178231' }]
    const { calls, fetchText } = fakeFetch(() => listBody([]))
    const adapter = createXArticlesAdapter({ now: () => NOW, log: () => undefined })
    const outcome = await adapter.collectDetailed!({ config: configWith(accounts), runId: 'run-1', fetchText })
    expect(outcome).toEqual({ records: [], emptyIsNormal: true })
    expect(calls).toEqual(['https://api.fxtwitter.com/2/profile/id:3178231/articles'])

    const failing = fakeFetch(() => { throw new Error('HTTP 500 while fetching x-articles.') })
    await expect(adapter.collectDetailed!({ config: configWith(accounts), runId: 'run-2', fetchText: failing.fetchText }))
      .rejects.toThrow('aborted: HTTP 500')
  })

  it('registers x-articles and x-bloggers separately (x-accounts stays unregistered)', () => {
    const adapter = getIntelligenceAdapter('x-articles')
    expect(adapter?.adapterType).toBe('rest-api-poller')
    expect(adapter?.parserVersion).toBe('x-articles-v1')
    expect(adapter?.supportedSourceIds).toEqual(['x-articles'])
    expect(getIntelligenceAdapter('x-accounts')).toBeUndefined()
    expect(getIntelligenceAdapter('x-bloggers')?.supportedSourceIds).toEqual(['x-bloggers'])
  })
})
