import { afterEach, describe, expect, it, vi } from 'vitest'

import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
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
      expect.arrayContaining(['window', 'limit', 'handle', 'itemId'])
    )
    expect((bloggerPostsTool.outputSchema as { properties?: Record<string, unknown> }).properties?.items).toBeDefined()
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
    await expect(handleGetBloggerPosts({ window: '24h', limit: 5, handle: '@Cobie', itemId: '99' }))
      .resolves.toEqual(view)
    expect(reader).toHaveBeenCalledWith({ window: '24h', limit: 5, handle: '@Cobie', itemId: '99' })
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
    expect(reader).toHaveBeenNthCalledWith(1, { window: '7d' })
    expect(reader).toHaveBeenNthCalledWith(2, { window: '7d' })
  })

  it('fails closed on the IPC channel when bloggerFeed is not wired', async () => {
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown> | unknown>()
    registerIntelligenceIpc(((_p: string, method: string, handler: (payload?: unknown) => Promise<unknown> | unknown) => {
      handlers.set(method, handler)
    }) as never, 'test-product', { service: () => ({}) as never })
    await expect(Promise.resolve(handlers.get(INTELLIGENCE_IPC_CHANNELS.getBloggerFeed)!({}))).rejects.toThrow('Blogger feed is unavailable.')
  })
})
