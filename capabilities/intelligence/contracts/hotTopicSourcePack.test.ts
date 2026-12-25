import { describe, expect, it } from 'vitest'

import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import type { HotTopicProofRecord } from './hotTopicProof'
import { hotTopicSourcePackOf } from './hotTopicSourcePack'

const NOW = '2026-12-26T02:00:00.000Z'

function topic(overrides: Partial<SquareHotTopicTopicState> = {}): SquareHotTopicTopicState {
  return {
    slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/btc-etf',
    rank: 1, discussingCount: 12345, firstSeenAt: '2026-12-25T12:00:00.000Z',
    lastSeenAt: '2026-12-26T01:30:00.000Z', seenCount: 2,
    classifyState: 'classified', interpretedState: 'none',
    classificationJson: JSON.stringify({ marketInfo: true }), ...overrides
  }
}

function proof(overrides: Partial<HotTopicProofRecord> = {}): HotTopicProofRecord {
  return {
    slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: topic().topicUrl, rank: 1, discussingCount: 12345,
    firstSeenAt: '2026-12-25T12:00:00.000Z', marketInfo: true, state: 'proven', attempts: 1,
    lastErrorCode: 'none', sourceUrl: 'https://www.coindesk.com/markets/btc-etf/',
    sourceName: 'CoinDesk', evidence: 'Bitcoin ETF inflows returned on Friday.',
    evidenceKind: 'fetched-article', proofFetchedAt: '2026-12-26T01:00:00.000Z', eligible: true,
    updatedAt: '2026-12-26T01:00:00.000Z', ...overrides
  }
}

describe('hotTopicSourcePack（#88 热点原文包：纯投影，四态与具名原因分开）', () => {
  it('proven 且 proofFetchedAt≤24h → available：元数据 + 来源/证据全文原样；不调用网络/不写库', () => {
    const pack = hotTopicSourcePackOf({ topic: topic(), proofRecord: proof(), now: NOW })!
    expect(pack).toMatchObject({
      slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: topic().topicUrl, rank: 1, discussingCount: 12345,
      firstSeenAt: '2025-12-25T12:00:00.000Z'.replace('2025', '2026'), assembledAt: NOW, state: 'available'
    })
    expect(pack.reasonCode).toBeUndefined()
    expect(pack.source).toEqual({
      name: 'CoinDesk', url: 'https://www.coindesk.com/markets/btc-etf/',
      evidence: 'Bitcoin ETF inflows returned on Friday.', evidenceKind: 'fetched-article',
      fetchedAt: '2026-12-26T01:00:00.000Z'
    })
    expect(Object.isFrozen(pack)).toBe(true)
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof(), now: NOW })).toEqual(pack)
  })

  it('proven 超过 24h → stale/proof-stale，只留元数据、不注入来源证据', () => {
    const stale = hotTopicSourcePackOf({ topic: topic(), proofRecord: proof(), now: '2026-12-27T02:00:00.000Z' })!
    expect(stale).toMatchObject({ state: 'stale', reasonCode: 'proof-stale' })
    expect(stale.source).toBeUndefined()
  })

  it('proven 字段不完整/proofFetchedAt 非法 → unavailable/proof-shape-invalid；无 source', () => {
    for (const bad of [
      proof({ evidence: '' }), proof({ sourceUrl: 'http://127.0.0.1/x' }),
      proof({ proofFetchedAt: 'not-a-date' }), proof({ proofFetchedAt: undefined })
    ]) {
      const pack = hotTopicSourcePackOf({ topic: topic(), proofRecord: bad, now: NOW })!
      expect(pack).toMatchObject({ state: 'unavailable', reasonCode: 'proof-shape-invalid' })
      expect(pack.source).toBeUndefined()
    }
  })

  it('unproven→empty/proof-unproven；unavailable/exhausted→unavailable 带具名原因；pending/missing/filtered 各自具名', () => {
    const unproven = hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'unproven' }), now: NOW })!
    expect(unproven).toMatchObject({ state: 'empty', reasonCode: 'proof-unproven' })
    expect(unproven.source).toBeUndefined()
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'unavailable', lastErrorCode: 'search-timeout' }), now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'proof-search-timeout' })
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'unavailable', lastErrorCode: 'provider-not-ready' }), now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'provider-not-ready' })
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'exhausted', lastErrorCode: 'fetch-error' }), now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'proof-exhausted' })
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'pending' }), now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'proof-pending' })
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: undefined, now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'proof-missing' })
    expect(hotTopicSourcePackOf({ topic: topic(), proofRecord: proof({ state: 'filtered' }), now: NOW }))
      .toMatchObject({ state: 'unavailable', reasonCode: 'proof-filtered' })
  })

  it('marketInfo=false 不建包（undefined）；marketInfo 未判仍可建包但无 proof', () => {
    expect(hotTopicSourcePackOf({
      topic: topic({ classificationJson: JSON.stringify({ marketInfo: false }) }), proofRecord: proof(), now: NOW
    })).toBeUndefined()
    expect(hotTopicSourcePackOf({
      topic: topic({ classificationJson: undefined }), proofRecord: undefined, now: NOW
    })).toMatchObject({ state: 'unavailable', reasonCode: 'proof-missing' })
  })
})
