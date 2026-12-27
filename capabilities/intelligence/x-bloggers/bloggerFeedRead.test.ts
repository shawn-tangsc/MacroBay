import { describe, expect, it } from 'vitest'

import { createRawRecordStore } from '@capabilities/data-sources'
import type { IntelligenceSourceDefinition, RawIntelligenceRecord } from '@capabilities/data-sources'

import { BLOGGER_FEED_MATERIAL_MAX_LIMIT } from '../contracts/bloggerPosts'
import { bloggerPostKeyOf, contentSigOfText } from '../contracts/bloggerValueVerdict'
import type { XBloggerWhitelistReadResult } from '../contracts/xBloggerWhitelist'
import { createBloggerFeedReader } from './bloggerFeedRead'
import { createBloggerMetricsStore, type BloggerMetricsStore } from '../store/bloggerMetricsStore'
import { xBloggerRawRecordOf, type XBloggerPost } from './xBloggersParser'

const NOW = '2026-12-24T05:00:00.000Z'

function post(overrides: Partial<XBloggerPost> & { id: string }): XBloggerPost {
  return {
    id: overrides.id,
    handle: overrides.handle ?? 'Cobie',
    ...(overrides.displayName ? { displayName: overrides.displayName } : {}),
    postedAt: overrides.postedAt ?? '2026-12-23T21:00:00.000Z',
    url: overrides.url ?? `https://x.com/${overrides.handle ?? 'Cobie'}/status/${overrides.id}`,
    text: overrides.text ?? `Opinion post ${overrides.id}`,
    ...(overrides.metrics === undefined ? {} : { metrics: overrides.metrics }),
    mediaCount: 1
  }
}

function definitionWith(accounts: readonly Record<string, unknown>[], readiness: 'live' | 'planned' = 'live'): IntelligenceSourceDefinition {
  return {
    sourceId: 'x-bloggers',
    displayName: 'X blogger posts',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    executionMode: 'polling',
    authMode: 'none',
    category: 'mainstream-news',
    trustLevel: 'medium',
    language: 'en',
    defaultCollectionPreset: 'balanced',
    defaultRetentionMode: 'balanced',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    supportsRunNow: true,
    supportsReplay: true,
    collectionOwner: 'adapter',
    sourceSpecificFields: [],
    visibility: 'visible',
    parserStrategy: 'x-bloggers-v1',
    adapterConfig: { apiBaseUrl: 'https://api.fxtwitter.com/2', accounts, maxAgeDays: 7 },
    readiness,
    sourceKind: 'social-sentiment',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  } as IntelligenceSourceDefinition
}

function readerWith(options: {
  posts?: readonly XBloggerPost[]
  accounts?: readonly Record<string, unknown>[]
  enabled?: boolean
  readiness?: 'live' | 'planned'
  rawRecordStore?: Parameters<typeof createBloggerFeedReader>[0]['rawRecordStore']
  readValueVerdicts?: Parameters<typeof createBloggerFeedReader>[0]['readValueVerdicts']
  metricsStore?: BloggerMetricsStore
  readWhitelist?: () => XBloggerWhitelistReadResult
  now?: string
} = {}) {
  const store = createRawRecordStore()
  const posts = options.posts ?? []
  for (const entry of posts) {
    const record = xBloggerRawRecordOf({
      config: { sourceId: 'x-bloggers' } as never,
      runId: 'run-1',
      post: entry
    })
    expect(store.appendRawRecord(record)).toBeDefined()
  }
  const definition = definitionWith(options.accounts ?? [{ restId: '1' }], options.readiness ?? 'live')
  return createBloggerFeedReader({
    rawRecordStore: options.rawRecordStore ?? store,
    resolveDefinition: () => definition,
    resolveProfile: async () => ({
      profileId: 'x-bloggers-profile',
      sourceId: 'x-bloggers',
      enabled: options.enabled ?? true,
      collectionPreset: 'balanced',
      scopePolicy: 'all',
      rawArchiveEnabled: true,
      retentionMode: 'balanced',
      autoReplayAfterParserUpgrade: true,
      updatedAt: NOW
    }),
    now: () => options.now ?? NOW,
    // 默认把本用例建的帖都标成 keep（价值门槛由专门用例覆盖）；不传 posts 的自定义 raw store 用例自行给。
    readValueVerdicts: options.readValueVerdicts ?? (() => posts.map((entry) => ({
      postKey: bloggerPostKeyOf(entry.id),
      verdict: 'keep' as const,
      contentSig: contentSigOfText(entry.text)
    }))),
    ...(options.readWhitelist === undefined ? {} : { readWhitelist: options.readWhitelist }),
    ...(options.metricsStore === undefined ? {} : { metricsStore: options.metricsStore })
  })
}

describe('bloggerFeedRead', () => {
  it('reads raw records as available, sorted newest first with default limit 30 and handle/displayName', async () => {
    const posts = [
      post({ id: '1', postedAt: '2026-12-20T10:00:00.000Z', handle: 'Cobie', displayName: 'Cobie' }),
      post({ id: '2', postedAt: '2026-12-23T21:00:00.000Z', handle: '0xngmi', displayName: '0xngmi' }),
      post({ id: '3', postedAt: '2026-12-22T10:00:00.000Z', handle: 'EmberCN', text: '中文观点帖' })
    ]
    const read = readerWith({ posts })
    const view = await read({})
    expect(view).toMatchObject({ state: 'available', asOf: NOW, generatedAt: NOW })
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items.map((item) => item.id)).toEqual(['2', '3', '1'])
    expect(view.items[0]).toEqual({
      id: '2',
      handle: '0xngmi',
      displayName: '0xngmi',
      postedAt: '2026-12-23T21:00:00.000Z',
      url: 'https://x.com/0xngmi/status/2',
      text: 'Opinion post 2',
      textState: 'available'
    })
    expect(view.items[2]?.handle).toBe('Cobie')
  })

  it('separates empty causes: no-whitelist, source-disabled and no-posts', async () => {
    expect(await readerWith({ accounts: [] })({})).toMatchObject({ state: 'empty', cause: 'no-whitelist' })
    expect(await readerWith({ enabled: false })({})).toMatchObject({ state: 'empty', cause: 'source-disabled' })
    expect(await readerWith({ readiness: 'planned' })({})).toMatchObject({ state: 'empty', cause: 'source-disabled' })
    expect(await readerWith({ posts: [] })({})).toMatchObject({ state: 'empty', cause: 'no-posts' })
  })

  it('applies 7d/24h windows, handle, itemId, limit and 8000-char truncation', async () => {
    const posts = [
      post({ id: 'old', postedAt: '2026-12-10T00:00:00.000Z' }),
      post({ id: 'recent', postedAt: '2026-12-23T21:00:00.000Z', handle: 'Cobie' }),
      post({ id: 'other', postedAt: '2026-12-22T21:00:00.000Z', handle: '0xngmi', text: 'x'.repeat(9000) })
    ]
    const read = readerWith({ posts })
    const seven = await read({})
    if (seven.state !== 'available') throw new Error('expected available')
    expect(seven.items.map((item) => item.id)).toEqual(['recent', 'other'])
    const day = await read({ window: '24h' })
    if (day.state !== 'available') throw new Error('expected available')
    expect(day.items.map((item) => item.id)).toEqual(['recent'])
    const byHandle = await read({ handle: '@0xngmi' })
    if (byHandle.state !== 'available') throw new Error('expected available')
    expect(byHandle.items[0]).toMatchObject({ id: 'other', textState: 'available', truncated: true })
    expect(byHandle.items[0]?.text).toHaveLength(8000)
    const byId = await read({ itemId: 'recent' })
    if (byId.state !== 'available') throw new Error('expected available')
    expect(byId.items.map((item) => item.id)).toEqual(['recent'])
    expect((await read({ limit: 1 })).state).toBe('available')
  })

  it('marks a payload that cannot be read as textState unreadable, never as empty text', async () => {
    const record = {
      rawRecordId: 'raw-1',
      sourceId: 'x-bloggers',
      runId: 'run-1',
      externalId: '999',
      sourceUrl: 'https://x.com/Cobie/status/999',
      publishedAt: '2026-12-23T21:00:00.000Z',
      detectedAt: '2026-12-24T00:00:00.000Z',
      payloadFormat: 'json',
      payloadRefType: 'file',
      payloadFileRef: 'missing-payload.json',
      payloadHash: 'hash',
      sourceDedupeKey: 'x:post:999',
      processingOwner: 'generic-intelligence',
      processingState: 'ignored',
      parserVersion: 'x-bloggers-v1',
      storageTier: 'hot',
      archiveStatus: 'none',
      payloadMetaJson: JSON.stringify({ handle: 'Cobie', displayName: 'Cobie' })
    } as RawIntelligenceRecord
    const read = readerWith({
      rawRecordStore: {
        listBySourceId: () => [record],
        readPayloadBody: () => ({ state: 'missing' })
      }
    })
    // r55 §十二：读不到正文的帖按未判处理（不展示），不当成「没有文字」放行。
    await expect(read({})).resolves.toMatchObject({ state: 'empty', cause: 'no-posts' })
    // 即使价值库里有 keep 判定，读不到正文仍不展示（正文签名无法核对）。
    const withKeep = readerWith({
      rawRecordStore: {
        listBySourceId: () => [record],
        readPayloadBody: () => ({ state: 'missing' })
      },
      readValueVerdicts: () => [{ postKey: bloggerPostKeyOf('999'), verdict: 'keep', contentSig: contentSigOfText('') }]
    })
    await expect(withKeep({})).resolves.toMatchObject({ state: 'empty', cause: 'no-posts' })
  })

  it('returns more than 30 posts when the caller asks up to the material max (full 7-day material)', async () => {
    const posts = Array.from({ length: 35 }, (_, index) => post({
      id: String(1000 + index),
      postedAt: new Date(Date.UTC(2026, 11, 23, 12) - index * 3600_000).toISOString()
    }))
    const read = readerWith({ posts })
    const page = await read({})
    if (page.state !== 'available') throw new Error('expected available')
    expect(page.items).toHaveLength(30)
    const full = await read({ limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT })
    if (full.state !== 'available') throw new Error('expected available')
    expect(full.items).toHaveLength(35)
    expect(full.items[0]?.id).toBe('1000')
    expect(full.items[34]?.id).toBe('1034')
  })

  it('caps an oversized request at the material max (200)', async () => {
    const posts = Array.from({ length: 205 }, (_, index) => post({
      id: String(2000 + index),
      postedAt: new Date(Date.UTC(2026, 11, 23, 12) - index * 1800_000).toISOString()
    }))
    const read = readerWith({ posts })
    const full = await read({ limit: 9999 })
    if (full.state !== 'available') throw new Error('expected available')
    expect(full.items).toHaveLength(200)
  })

  it('returns unavailable on read failure or invalid asOf, never as empty', async () => {
    const failing = readerWith({
      rawRecordStore: {
        listBySourceId: () => { throw new Error('raw-store-failed') },
        readPayloadBody: () => ({ state: 'missing' })
      }
    })
    await expect(failing({})).resolves.toMatchObject({ state: 'unavailable', reason: 'raw-store-failed' })
    const read = readerWith({ posts: [] })
    await expect(read({ asOf: 'not-a-date' })).resolves.toMatchObject({ state: 'unavailable', reason: 'invalid-as-of' })
  })

  it('paginates by postedAt desc, id desc with cursor; nextCursor only when more pages exist', async () => {
    const posts = [
      post({ id: 'a', postedAt: '2026-12-23T10:00:00.000Z' }),
      post({ id: 'c', postedAt: '2026-12-23T12:00:00.000Z' }),
      post({ id: 'b', postedAt: '2026-12-23T12:00:00.000Z' }),
      post({ id: 'e', postedAt: '2026-12-23T09:00:00.000Z' }),
      post({ id: 'd', postedAt: '2026-12-23T09:00:00.000Z' })
    ]
    const read = readerWith({ posts })
    const first = await read({ limit: 2 })
    if (first.state !== 'available') throw new Error('expected available')
    expect(first.items.map(item => item.id)).toEqual(['c', 'b'])
    expect(first.nextCursor).toBeTypeOf('string')
    const second = await read({ limit: 2, cursor: first.nextCursor })
    if (second.state !== 'available') throw new Error('expected available')
    expect(second.items.map(item => item.id)).toEqual(['a', 'e'])
    expect(second.nextCursor).toBeTypeOf('string')
    const third = await read({ limit: 2, cursor: second.nextCursor })
    if (third.state !== 'available') throw new Error('expected available')
    expect(third.items.map(item => item.id)).toEqual(['d'])
    expect(third.nextCursor).toBeUndefined()
  })

  it('cursor pages the full 7-day set without duplicates or gaps (material sync path)', async () => {
    const posts = Array.from({ length: 75 }, (_, index) => post({
      id: String(3000 + index),
      postedAt: new Date(Date.UTC(2026, 11, 23, 12) - index * 3600_000).toISOString()
    }))
    const read = readerWith({ posts })
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page += 1) {
      const view = await read(cursor === undefined
        ? { limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT }
        : { limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT, cursor })
      if (view.state !== 'available') throw new Error('expected available')
      seen.push(...view.items.map(item => item.id))
      if (view.nextCursor === undefined) break
      cursor = view.nextCursor
    }
    expect(seen).toHaveLength(75)
    expect(new Set(seen).size).toBe(75)
  })

  it('rejects a malformed cursor as unavailable (not empty)', async () => {
    const read = readerWith({ posts: [post({ id: '1' })] })
    await expect(read({ cursor: 'not-a-cursor' })).resolves.toMatchObject({ state: 'unavailable', reason: 'invalid-cursor' })
  })

  it('passes parsed counts through to feed items; old payloads without counts omit metrics', async () => {
    const metricsStore = createBloggerMetricsStore(':memory:')
    metricsStore.recordObservation({
      postKey: 'x-post:m1', postId: 'm1', handle: 'Cobie',
      url: 'https://x.com/Cobie/status/m1', postedAt: '2026-12-23T21:00:00.000Z',
      observedAt: '2026-12-23T22:00:00.000Z', source: 'media',
      counts: { views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 0 }
    })
    const read = readerWith({ posts: [post({ id: 'm1' }), post({ id: 'old' })], metricsStore })
    const view = await read({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.metricsState).toBe('available')
    expect(view.items.find((item) => item.id === 'm1')?.metrics).toMatchObject({
      postKey: 'x-post:m1',
      latest: {
        observedAt: '2026-12-23T22:00:00.000Z',
        source: 'media',
        counts: { views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 0 }
      },
      growthState: 'outside-6h'
    })
    expect(view.items.find((item) => item.id === 'old')).not.toHaveProperty('metrics')
  })

  it('metrics store not wired: metricsState unavailable, items stay readable without metrics', async () => {
    const read = readerWith({ posts: [post({ id: 'm1' })] })
    const view = await read({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.metricsState).toBe('unavailable')
    expect(view.items[0]).not.toHaveProperty('metrics')
  })

  it('attaches whitelist description by handle ignoring case; accounts without description omit the field', async () => {
    const posts = [
      post({ id: '1', handle: 'EmberCN', displayName: '余烬' }),
      post({ id: '2', handle: 'cz_binance', displayName: 'CZ' }),
      post({ id: '3', handle: 'sama', displayName: 'Sam Altman' })
    ]
    const read = readerWith({
      posts,
      readWhitelist: () => ({
        state: 'ok',
        updatedAt: NOW,
        accounts: [
          { restId: '1499656309565657089', handle: 'embercn', label: 'EmberCN', description: '链上数据分析博主', tier: 'kol' },
          { restId: '902926941413453824', handle: 'cz_binance', label: 'CZ', description: '币安创始人', tier: 'kol' },
          { restId: '1605', handle: 'sama', label: 'Sam Altman', tier: 'kol' }
        ]
      })
    })
    const view = await read({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items.find((item) => item.id === '1')?.description).toBe('链上数据分析博主')
    expect(view.items.find((item) => item.id === '2')?.description).toBe('币安创始人')
    expect(view.items.find((item) => item.id === '3')).not.toHaveProperty('description')
  })

  it('uses defaults description when whitelist file is missing; whitelist read error stays unavailable', async () => {
    const posts = [post({ id: '1', handle: 'EmberCN', displayName: '余烬' })]
    const defaults = readerWith({
      posts,
      accounts: [{ restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', description: '链上数据分析博主', tier: 'kol' }],
      readWhitelist: () => ({ state: 'missing' })
    })
    const view = await defaults({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items[0]?.description).toBe('链上数据分析博主')
    const errored = readerWith({
      posts,
      readWhitelist: () => ({ state: 'error', reason: 'invalid-json' })
    })
    await expect(errored({})).resolves.toMatchObject({ state: 'unavailable', reason: 'x-blogger-whitelist-unreadable' })
  })

  it('attaches whitelist label by handle ignoring case; accounts without label omit it while description stays', async () => {
    const posts = [
      post({ id: '1', handle: 'cz_binance', displayName: 'CZ' }),
      post({ id: '2', handle: 'sama', displayName: 'Sam Altman' }),
      post({ id: '3', handle: 'no_label', displayName: 'No Label' })
    ]
    const read = readerWith({
      posts,
      readWhitelist: () => ({
        state: 'ok',
        updatedAt: NOW,
        accounts: [
          { restId: '902926941413453824', handle: 'CZ_Binance', label: 'CZ', description: '币安创始人', tier: 'kol' },
          { restId: '1605', handle: 'sama', label: 'Sam Altman', tier: 'kol' },
          { restId: '1', handle: 'no_label', description: '只有备注没有名字', tier: 'kol' }
        ]
      })
    })
    const view = await read({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items.find((item) => item.id === '1')).toMatchObject({ label: 'CZ', description: '币安创始人' })
    expect(view.items.find((item) => item.id === '2')).toMatchObject({ label: 'Sam Altman' })
    expect(view.items.find((item) => item.id === '2')).not.toHaveProperty('description')
    const noLabel = view.items.find((item) => item.id === '3')
    expect(noLabel).not.toHaveProperty('label')
    expect(noLabel?.description).toBe('只有备注没有名字')
  })
})
