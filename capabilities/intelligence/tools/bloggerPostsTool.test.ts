import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createRawRecordStore } from '@capabilities/data-sources'
import { BLOGGER_FEED_MATERIAL_MAX_LIMIT, BLOGGER_FEED_MAX_LIMIT } from '../contracts/bloggerPosts'
import { bloggerPostKeyOf, contentSigOfText } from '../contracts/bloggerValueVerdict'
import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import { createBloggerFeedReader } from '../x-bloggers/bloggerFeedRead'
import { xBloggerRawRecordOf } from '../x-bloggers/xBloggersParser'
import { registerIntelligenceIpc } from '../ipc/registerIntelligenceIpc'
import { bloggerPostsTool, handleGetBloggerPosts, setBloggerPostsToolReader } from './bloggerPostsTool'

afterEach(() => {
  setBloggerPostsToolReader(undefined)
})

describe('get_blogger_posts tool', () => {
  it('declares opinion material semantics and the window/limit/handle/itemId schema', () => {
    expect(bloggerPostsTool.readOnly).toBe(true)
    expect(bloggerPostsTool.requiresApproval).toBe('never')
    expect(bloggerPostsTool.description).toContain('观点素材')
    expect(bloggerPostsTool.description).toContain('@handle')
    expect(bloggerPostsTool.description).toContain('非事实读数')
    expect(bloggerPostsTool.description).toContain('不评分')
    expect(Object.keys(bloggerPostsTool.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['window', 'limit', 'handle', 'itemId', 'cursor'])
    )
    expect((bloggerPostsTool.outputSchema as { properties?: Record<string, unknown> }).properties?.items).toBeDefined()
    expect((bloggerPostsTool.outputSchema as { properties?: Record<string, unknown> }).properties?.nextCursor).toBeDefined()
    expect(bloggerPostsTool.description).toContain('nextCursor')
    expect((bloggerPostsTool.inputSchema.properties as { limit?: { maximum?: number } }).limit?.maximum)
      .toBe(BLOGGER_FEED_MATERIAL_MAX_LIMIT)
  })

  it('delegates to the bound read function and returns its view unchanged', async () => {
    const view = {
      state: 'available' as const,
      asOf: '2026-12-24T05:00:00.000Z',
      generatedAt: '2026-12-24T05:00:00.000Z',
      items: [{
        id: '99',
        handle: 'Cobie',
        postedAt: '2026-12-23T21:00:00.000Z',
        url: 'https://x.com/Cobie/status/99',
        text: 'opinion',
        textState: 'available' as const
      }]
    }
    const reader = vi.fn(async () => view)
    setBloggerPostsToolReader(reader)
    await expect(handleGetBloggerPosts({ window: '24h', limit: 5, handle: '@Cobie', itemId: '99', cursor: 'c-1' }))
      .resolves.toEqual(view)
    expect(reader).toHaveBeenCalledWith({ window: '24h', limit: 5, handle: '@Cobie', itemId: '99', cursor: 'c-1' })
  })

  it('fails closed with unavailable when the read function is not wired', async () => {
    setBloggerPostsToolReader(undefined)
    const result = await handleGetBloggerPosts({}) as { state: string; reason?: string }
    expect(result.state).toBe('unavailable')
    expect(result.reason).toBe('blogger-feed-reader-unwired')
  })

  it('shares the same reader between the tool and the getBloggerFeed IPC channel', async () => {
    const reader = vi.fn(async () => ({
      state: 'empty' as const,
      asOf: '2026-12-24T05:00:00.000Z',
      generatedAt: '2026-12-24T05:00:00.000Z',
      cause: 'no-posts' as const
    }))
    setBloggerPostsToolReader(reader)
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown> | unknown>()
    const register = (_productId: string, method: string, handler: (payload?: unknown) => Promise<unknown> | unknown) => {
      handlers.set(method, handler)
    }
    registerIntelligenceIpc(register as never, 'test-product', {
      service: () => ({}) as never,
      bloggerFeed: reader
    })
    await handleGetBloggerPosts({ window: '7d' })
    await handlers.get(INTELLIGENCE_IPC_CHANNELS.getBloggerFeed)!({ window: '7d' })
    expect(reader).toHaveBeenCalledTimes(2)
    expect(reader).toHaveBeenNthCalledWith(1, { window: '7d', limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT })
    expect(reader).toHaveBeenNthCalledWith(2, { window: '7d' })
  })

  it('defaults to the material max so 7-day whitelist posts beyond the page 30 are all returned', async () => {
    const store = createRawRecordStore()
    const posts = Array.from({ length: 35 }, (_, index) => ({
      id: String(3000 + index),
      handle: 'EmberCN',
      postedAt: new Date(Date.UTC(2026, 11, 23, 12) - index * 3600_000).toISOString(),
      url: `https://x.com/EmberCN/status/${3000 + index}`,
      text: `opinion ${index}`,
      mediaCount: 1
    }))
    for (const post of posts) {
      expect(store.appendRawRecord(xBloggerRawRecordOf({
        config: { sourceId: 'x-bloggers' } as never,
        runId: 'run-1',
        post
      }))).toBeDefined()
    }
    const read = createBloggerFeedReader({
      rawRecordStore: store,
      resolveDefinition: () => ({
        sourceId: 'x-bloggers',
        adapterConfig: { accounts: [{ restId: '1' }], maxAgeDays: 7 },
        readiness: 'live'
      } as never),
      resolveProfile: async () => ({
        profileId: 'x-bloggers-profile',
        sourceId: 'x-bloggers',
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-24T05:00:00.000Z'
      }),
      now: () => '2026-12-24T05:00:00.000Z',
      readValueVerdicts: () => posts.map((post) => ({
        postKey: bloggerPostKeyOf(post.id),
        verdict: 'keep' as const,
        contentSig: contentSigOfText(post.text)
      }))
    })
    setBloggerPostsToolReader(read)
    const page = await read({})
    if (page.state !== 'available') throw new Error('expected available')
    expect(page.items).toHaveLength(BLOGGER_FEED_MAX_LIMIT)
    const tool = await handleGetBloggerPosts({}) as { state: string; items?: unknown[] }
    expect(tool.state).toBe('available')
    expect(tool.items).toHaveLength(35)
  })

  it('keeps the page IPC at the 30-post display cap when a larger limit is sent', async () => {
    const reader = vi.fn(async () => ({
      state: 'empty' as const,
      asOf: '2026-12-24T05:00:00.000Z',
      generatedAt: '2026-12-24T05:00:00.000Z',
      cause: 'no-posts' as const
    }))
    setBloggerPostsToolReader(reader)
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown> | unknown>()
    registerIntelligenceIpc(((_p: string, method: string, handler: (payload?: unknown) => Promise<unknown> | unknown) => {
      handlers.set(method, handler)
    }) as never, 'test-product', { service: () => ({}) as never, bloggerFeed: reader })
    await handlers.get(INTELLIGENCE_IPC_CHANNELS.getBloggerFeed)!({ window: '7d', limit: 50 })
    expect(reader).toHaveBeenCalledWith({ window: '7d', limit: BLOGGER_FEED_MAX_LIMIT })
  })

  it('fails closed on the IPC channel when bloggerFeed is not wired', async () => {
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown> | unknown>()
    registerIntelligenceIpc(((_p: string, method: string, handler: (payload?: unknown) => Promise<unknown> | unknown) => {
      handlers.set(method, handler)
    }) as never, 'test-product', { service: () => ({}) as never })
    await expect(Promise.resolve(handlers.get(INTELLIGENCE_IPC_CHANNELS.getBloggerFeed)!({}))).rejects.toThrow('Blogger feed is unavailable.')
  })

  it('供料读口与 lead verdict/交接库解耦：判否/未判/判不出都不筛 feed；价值门槛只走 readValueVerdicts（静态反向守卫）', () => {
    const read = readFileSync(new URL('../x-bloggers/bloggerFeedRead.ts', import.meta.url), 'utf8')
    const tool = readFileSync(new URL('./bloggerPostsTool.ts', import.meta.url), 'utf8')
    // lead 判定/交接库仍与 feed 解耦；信息价值门槛（r55 §十二）是独立依赖 readValueVerdicts。
    for (const forbidden of ['monkey_lead_verdict', 'monkeyHandoff', 'monkey_handoff', 'leadVerdict', 'queryMonkeyHandoffLeads']) {
      expect(read, forbidden).not.toContain(forbidden)
      expect(tool, forbidden).not.toContain(forbidden)
    }
    // 读函数依赖只有 raw record / 定义 / profile / now / 价值判定读口：没有任何 lead 判定或交接读口。
    expect(read).toContain("rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>")
    expect(read).toContain('resolveDefinition')
    expect(read).toContain('resolveProfile')
    expect(read).toContain('readValueVerdicts')
    expect(read).not.toContain('readPorts')
  })
})
