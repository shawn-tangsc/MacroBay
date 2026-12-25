import { afterEach, describe, expect, it } from 'vitest'

import type { SquareHotTopicsNewTopicLedgerRow } from '../contracts/hotTopicsNewArrivalSentences'
import {
  bindNewHotTopicsReader,
  buildNewHotTopicsFeed,
  readNewHotTopicsAt,
  setNewHotTopicsReader
} from './newHotTopicsRead'

const NOW = '2026-12-24T16:00:00.000Z'
const defaultProof = {
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/btc/',
  evidence: 'Bitcoin ETF inflows returned.',
  evidenceKind: 'fetched-article' as const,
  fetchedAt: '2026-12-24T15:00:00.000Z'
}

function row(overrides: Partial<SquareHotTopicsNewTopicLedgerRow> & { slug: string }): SquareHotTopicsNewTopicLedgerRow {
  const proofGiven = Object.prototype.hasOwnProperty.call(overrides, 'proof')
  const proof = proofGiven ? overrides.proof : (overrides.marketInfo === true ? defaultProof : undefined)
  return {
    slug: overrides.slug,
    topicTag: overrides.topicTag ?? `#${overrides.slug}`,
    topicUrl: overrides.topicUrl ?? `https://www.binance.com/zh-CN/square/hashtag/${overrides.slug}`,
    rank: overrides.rank ?? 1,
    ...(overrides.discussingCount === undefined ? {} : { discussingCount: overrides.discussingCount }),
    firstCapturedAt: overrides.firstCapturedAt ?? '2026-12-24T14:30:00.000Z',
    ...(overrides.marketInfo === undefined ? {} : { marketInfo: overrides.marketInfo }),
    ...(overrides.pushAttemptedAt === undefined ? {} : { pushAttemptedAt: overrides.pushAttemptedAt }),
    ...(overrides.notifiedAt === undefined ? {} : { notifiedAt: overrides.notifiedAt }),
    ...(overrides.notificationRecordId === undefined ? {} : { notificationRecordId: overrides.notificationRecordId }),
    ...(proof === undefined ? {} : { proof })
  }
}

afterEach(() => { setNewHotTopicsReader(undefined) })

describe('buildNewHotTopicsFeed（巳蛇新热点读口 §13/§十九）', () => {
  it('returns only marketInfo===true topics, ignores notified_at, sorts firstCapturedAt desc and preserves rank', () => {
    const rows = [
      row({ slug: 'A', rank: 1, marketInfo: true, discussingCount: 100 }),
      row({ slug: 'B', rank: 2, marketInfo: false }),
      row({ slug: 'C', rank: 3 }),
      row({ slug: 'D', rank: 4, marketInfo: true, firstCapturedAt: '2026-12-24T15:00:00.000Z', notifiedAt: '2026-12-24T15:05:00.000Z', notificationRecordId: 'rec-x' }),
      row({ slug: 'E', rank: 5, marketInfo: true, firstCapturedAt: '2026-12-24T15:00:00.000Z', pushAttemptedAt: '2026-12-24T15:05:00.000Z' })
    ]
    const feed = buildNewHotTopicsFeed({ rows, now: NOW })
    expect(feed.state).toBe('available')
    if (feed.state !== 'available') throw new Error('expected available')
    expect(feed.items.map((item) => item.slug)).toEqual(['D', 'E', 'A'])
    expect(feed.items[0]).toEqual({
      slug: 'D', topicTag: '#D', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/D', rank: 4,
      firstCapturedAt: '2026-12-24T15:00:00.000Z', proof: defaultProof
    })
    // 未判/已过滤不出现。
    expect(feed.items.some((item) => item.slug === 'B' || item.slug === 'C')).toBe(false)
  })

  it('defaults to the last 24h, honours since/limit, caps at 50, and reports invalid since as unavailable', () => {
    const rows = [
      row({ slug: 'old', marketInfo: true, firstCapturedAt: '2026-12-23T10:00:00.000Z' }),
      row({ slug: 'fresh', marketInfo: true, firstCapturedAt: '2026-12-24T15:00:00.000Z' }),
      ...Array.from({ length: 60 }, (_, index) => row({
        slug: `bulk-${index}`,
        marketInfo: true,
        firstCapturedAt: `2026-12-24T14:${String(index % 60).padStart(2, '0')}:00.000Z`
      }))
    ]
    const feed = buildNewHotTopicsFeed({ rows, now: NOW })
    if (feed.state !== 'available') throw new Error('expected available')
    expect(feed.items.some((item) => item.slug === 'old')).toBe(false)
    expect(feed.items).toHaveLength(50)
    const sinceOld = buildNewHotTopicsFeed({ rows, now: NOW, query: { since: '2026-12-23T00:00:00.000Z', limit: 1 } })
    expect(sinceOld.state).toBe('available')
    if (sinceOld.state !== 'available') throw new Error('expected available')
    expect(sinceOld.items[0]?.slug).not.toBe('old')
    expect(buildNewHotTopicsFeed({ rows, now: NOW, query: { since: 'not-a-date' } }))
      .toEqual({ state: 'unavailable', reason: 'invalid-since' })
  })

  it('returns empty/no-new-topics when only filtered/undecided rows exist', () => {
    const rows = [row({ slug: 'T', marketInfo: false }), row({ slug: 'U' })]
    expect(buildNewHotTopicsFeed({ rows, now: NOW })).toEqual({ state: 'empty', cause: 'no-new-topics' })
  })

  it('returns only proven+eligible rows (proof present) and carries the proof projection', () => {
    const proof = {
      sourceName: 'CoinDesk',
      sourceUrl: 'https://www.coindesk.com/markets/btc/',
      evidence: 'Bitcoin ETF inflows returned.',
      evidenceKind: 'fetched-article' as const,
      fetchedAt: '2026-12-26T01:00:00.000Z'
    }
    const rows = [
      row({ slug: 'Proven', rank: 1, marketInfo: true, proof }),
      row({ slug: 'LegacyNoProof', rank: 2, marketInfo: true, proof: undefined })
    ]
    const feed = buildNewHotTopicsFeed({ rows, now: NOW })
    expect(feed.state).toBe('available')
    if (feed.state !== 'available') return
    expect(feed.items.map(item => item.slug)).toEqual(['Proven'])
    expect(feed.items[0]?.proof).toEqual(proof)
  })

  it('late-bound reader is explicit unavailable when unwired and binds the ledger source', () => {
    expect(readNewHotTopicsAt()).toEqual({ state: 'unavailable', reason: 'new-hot-topics-reader-unwired' })
    bindNewHotTopicsReader({ listNewTopics: () => [row({ slug: 'A', marketInfo: true })] }, () => NOW)
    const feed = readNewHotTopicsAt()
    expect(feed.state).toBe('available')
    if (feed.state === 'available') expect(feed.items[0]?.slug).toBe('A')
    setNewHotTopicsReader(() => { throw new Error('ledger-down') })
    expect(readNewHotTopicsAt()).toEqual({ state: 'unavailable', reason: 'ledger-down' })
  })
})
