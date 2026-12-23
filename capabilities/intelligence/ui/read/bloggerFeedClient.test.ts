import { describe, expect, it } from 'vitest'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import { createBloggerFeedClient } from './bloggerFeedClient'

const VIEW = {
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

describe('bloggerFeedClient', () => {
  it('calls the dedicated read-only channel and returns the feed view as-is', async () => {
    const seen: Array<{ method: string; query: unknown }> = []
    const client = createBloggerFeedClient(async (method, query) => {
      seen.push({ method, query })
      return VIEW
    })
    await expect(client.getFeed({ window: '24h', limit: 5 })).resolves.toEqual(VIEW)
    expect(seen).toEqual([{ method: INTELLIGENCE_IPC_CHANNELS.getBloggerFeed, query: { window: '24h', limit: 5 } }])
  })

  it('passes empty causes and unavailable through unchanged', async () => {
    const empty = { state: 'empty' as const, asOf: 'a', generatedAt: 'g', cause: 'no-posts' as const }
    await expect(createBloggerFeedClient(async () => empty).getFeed()).resolves.toEqual(empty)
    const unavailable = { state: 'unavailable' as const, asOf: 'a', generatedAt: 'g', reason: 'read failed' }
    await expect(createBloggerFeedClient(async () => unavailable).getFeed()).resolves.toEqual(unavailable)
  })

  it('keeps read failure as a rejection, never as empty, and rejects malformed responses', async () => {
    await expect(createBloggerFeedClient(async () => { throw new Error('ipc-failed') }).getFeed())
      .rejects.toThrow('ipc-failed')
    await expect(createBloggerFeedClient(async () => ({ state: 'available' })).getFeed())
      .rejects.toThrow('malformed')
  })
})
