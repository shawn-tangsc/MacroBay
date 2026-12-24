import { describe, expect, it, vi } from 'vitest'

import { createPostCandidateSourceReadPort } from './intelligenceReadPorts'

const EMPTY_WORTHY = { state: 'empty' as const, cause: 'no-worthy' as const }

describe('PostCandidateSourceReadPort.readNewHotTopics', () => {
  it('passes the new-hot-topics feed through and fails closed as unavailable when unwired', async () => {
    const feed = { state: 'available' as const, items: [{ slug: 'Alpha', topicTag: '#Alpha', topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha', rank: 1, firstCapturedAt: '2026-12-24T14:30:00.000Z' }] }
    const reader = vi.fn(async () => feed)
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY, readNewHotTopics: reader })
    await expect(port.readNewHotTopics({ since: '2026-12-24T00:00:00.000Z', limit: 5 })).resolves.toEqual(feed)
    expect(reader).toHaveBeenCalledWith({ since: '2026-12-24T00:00:00.000Z', limit: 5 })
    const unwired = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY })
    await expect(unwired.readNewHotTopics()).resolves.toEqual({ state: 'unavailable', reason: 'new-hot-topics-reader-unwired' })
  })
})
