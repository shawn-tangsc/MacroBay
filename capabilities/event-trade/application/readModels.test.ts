import { afterEach, describe, expect, it } from 'vitest'

import type { EventTradeRevision, EventTradeReviewRecord } from '../contracts/eventTradeRecords'
import { createEventTradeSqliteStore } from '../store/eventTradeStore'
import { priceBasisFor } from './assetConfig'
import { configureInstrumentPriceReads } from './instrumentPriceReader'
import {
  configureEventTradeStore,
  queryCurrentEventTrades,
  queryCurrentEventTradesWithQuotes,
  queryEventTradeDetail,
  queryEventTradeRecords,
  queryHomeEventTradeConclusionCard
} from './readModels'
import { brierScore, returnPercentFor } from './scoring'

const base = { eventKey: 'e', eventName: '事件', eventSourceType: 'scheduled' as const, instrumentKind: 'crypto-spot' as const, action: 'buy' as const, allocation: 'less' as const, horizon: '60m' as const, stop: [{ kind: 'price' as const, instrument: 'btc' as const, comparator: 'below' as const, levelRef: '24h-low' as const }], directionProbability: 60, directionProbabilityBasis: 'b', confidence: 'medium' as const, confidenceBasis: 'c', basis: 'b', evidenceRefIds: ['e1'], why: 'w', priceBasis: priceBasisFor('btc')!, entry: { price: 100, at: '2026-12-24T01:00:00.000Z', observedAt: '2026-12-24T01:00:00.000Z', resolution: '5m' as const }, dataCutoff: '2026-12-24T00:55:00.000Z', runId: 'r1', snapshot: { id: 's1', sha256: 'a'.repeat(64) }, marketImplied: { state: 'none' as const } }

function revision(recordId: string, instrument: EventTradeRevision['instrument'], expiryDueAt: string, publishedAt: string, overrides: Partial<EventTradeRevision> = {}): EventTradeRevision {
  return { ...base, recordId, version: 1, instrument, expiryDueAt, publishedAt, ...overrides }
}

function review(recordId: string, overrides: Partial<EventTradeReviewRecord> = {}): EventTradeReviewRecord {
  return { recordId, version: 1, attempt: 1, exitPrice: 110, exitObservedAt: '2026-12-24T02:00:00.000Z', returnPercent: 10, outcome: 'hit', computedAt: '2026-12-24T02:05:00.000Z', ...overrides }
}

function storeWith(revisions: readonly EventTradeRevision[], reviews: readonly EventTradeReviewRecord[] = []) {
  const store = createEventTradeSqliteStore(':memory:')
  for (const item of revisions) store.appendRevision(item)
  for (const item of reviews) store.appendReview(item)
  return store
}

afterEach(() => {
  configureEventTradeStore(undefined)
  configureInstrumentPriceReads(undefined)
})

describe('event-trade 读模型', () => {
  it('现在建议：按到期近→开仓晚→标的固定顺序；过期与已核对的不进；空态与读不到分开', () => {
    configureEventTradeStore(storeWith([
      revision('r-expired', 'btc', '2026-12-24T01:30:00.000Z', '2026-12-24T00:30:00.000Z'),
      revision('r-nvda', 'NVDA', '2026-12-24T03:30:00.000Z', '2026-12-24T01:05:00.000Z', { instrumentKind: 'us-equity', priceBasis: priceBasisFor('NVDA')! }),
      revision('r-btc', 'btc', '2026-12-24T03:00:00.000Z', '2026-12-24T01:00:00.000Z'),
      revision('r-eth', 'eth', '2026-12-24T02:30:00.000Z', '2026-12-24T01:10:00.000Z', { priceBasis: priceBasisFor('eth')! }),
      revision('r-closed', 'btc', '2026-12-24T01:40:00.000Z', '2026-12-24T00:40:00.000Z')
    ], [review('r-closed')]))
    const view = queryCurrentEventTrades({ asOf: '2026-12-24T02:00:00.000Z' })
    expect(view.state).toBe('available')
    if (view.state === 'available') {
      expect(view.items.map((item) => item.recordId)).toEqual(['r-eth', 'r-btc', 'r-nvda'])
    }
    configureEventTradeStore(storeWith([]))
    expect(queryCurrentEventTrades({ asOf: '2026-12-24T02:00:00.000Z' })).toEqual({ state: 'empty', asOf: '2026-12-24T02:00:00.000Z' })
    configureEventTradeStore(undefined)
    expect(queryCurrentEventTrades({ asOf: '2026-12-24T02:00:00.000Z' })).toEqual({ state: 'unavailable', reason: 'not-wired' })
  })

  it('首页结论卡：只取当前未过期前 2 条 + totalCount；没有则 empty；读不到是 unavailable', () => {
    configureEventTradeStore(storeWith([
      revision('r1', 'btc', '2026-12-24T03:00:00.000Z', '2026-12-24T01:00:00.000Z'),
      revision('r2', 'eth', '2026-12-24T02:30:00.000Z', '2026-12-24T01:10:00.000Z', { priceBasis: priceBasisFor('eth')! }),
      revision('r3', 'NVDA', '2026-12-24T03:30:00.000Z', '2026-12-24T01:05:00.000Z', { instrumentKind: 'us-equity', priceBasis: priceBasisFor('NVDA')! })
    ]))
    const card = queryHomeEventTradeConclusionCard({ asOf: '2026-12-24T02:00:00.000Z' })
    expect(card.state).toBe('available')
    if (card.state === 'available') {
      expect(card.totalCount).toBe(3)
      expect(card.items.map((item) => item.recordId)).toEqual(['r2', 'r1'])
    }
    configureEventTradeStore(storeWith([]))
    expect(queryHomeEventTradeConclusionCard({ asOf: '2026-12-24T02:00:00.000Z' })).toEqual({ state: 'empty' })
    configureEventTradeStore(undefined)
    expect(queryHomeEventTradeConclusionCard({ asOf: '2026-12-24T02:00:00.000Z' })).toEqual({ state: 'unavailable', reason: 'not-wired' })
  })

  it('当前建议带同源现价与纸面浮动盈亏；现价拿不到不给盈亏，不拿开仓价顶', async () => {
    configureEventTradeStore(storeWith([
      revision('r-btc', 'btc', '2026-12-24T03:00:00.000Z', '2026-12-24T01:00:00.000Z')
    ]))
    configureInstrumentPriceReads({
      marketWatch: {
        readCryptoSpotLivePrice: async (input) => ({
          ok: true,
          price: 110,
          observedAt: '2026-12-24T01:59:00.000Z',
          resolution: 'last',
          dataState: 'live',
          session: 'continuous',
          sourceId: input.priceBasis.sourceId,
          symbol: input.priceBasis.symbol,
          priceBasis: input.priceBasis
        })
      }
    })
    const withQuote = await queryCurrentEventTradesWithQuotes({ asOf: '2026-12-24T02:00:00.000Z' })
    expect(withQuote.state).toBe('available')
    if (withQuote.state === 'available') {
      expect(withQuote.items[0]?.quote).toEqual({
        state: 'available',
        price: 110,
        observedAt: '2026-12-24T01:59:00.000Z',
        dataState: 'live'
      })
      expect(withQuote.items[0]?.pnlPercent).toBe(10)
    }
    configureInstrumentPriceReads(undefined)
    const noQuote = await queryCurrentEventTradesWithQuotes({ asOf: '2026-12-24T02:00:00.000Z' })
    if (noQuote.state === 'available') {
      expect(noQuote.items[0]?.quote).toEqual({ state: 'unavailable', reason: 'not-wired' })
      expect(noQuote.items[0]?.pnlPercent).toBeUndefined()
    } else {
      throw new Error('expected available')
    }
  })

  it('记录与详情：已核对才进记录；Brier / outcome / 未核对成不进 Brier；详情两态', () => {
    configureEventTradeStore(storeWith([
      revision('r-hit', 'btc', '2026-12-24T02:00:00.000Z', '2026-12-24T01:00:00.000Z'),
      revision('r-miss', 'eth', '2026-12-24T02:00:00.000Z', '2026-12-24T01:00:00.000Z', { priceBasis: priceBasisFor('eth')!, directionProbability: 80 }),
      revision('r-unrev', 'NVDA', '2026-12-24T02:00:00.000Z', '2026-12-24T01:00:00.000Z', { instrumentKind: 'us-equity', priceBasis: priceBasisFor('NVDA')! }),
      revision('r-open', 'btc', '2026-12-24T05:00:00.000Z', '2026-12-24T01:30:00.000Z')
    ], [
      review('r-hit'),
      review('r-miss', { outcome: 'miss', returnPercent: -2, exitPrice: 98 }),
      review('r-unrev', { outcome: 'unreviewed', exitPrice: undefined, returnPercent: undefined, missingReason: 'no-bar-at-or-before' })
    ]))
    const records = queryEventTradeRecords()
    expect(records.state).toBe('available')
    if (records.state === 'available') {
      expect(records.records.map((row) => row.recordId).sort()).toEqual(['r-hit', 'r-miss', 'r-unrev'])
      expect(records.counts).toEqual({ hit: 1, miss: 1, stopped: 0, unreviewed: 1 })
      const hit = records.records.find((row) => row.recordId === 'r-hit')
      expect(hit?.brier).toBeCloseTo((0.6 - 1) ** 2)
      expect(records.records.find((row) => row.recordId === 'r-unrev')?.brier).toBeUndefined()
    }
    expect(brierScore(80, 'miss')).toBeCloseTo(0.64)
    expect(brierScore(80, 'stopped')).toBeCloseTo(0.64)
    expect(brierScore(80, 'unreviewed')).toBeUndefined()
    expect(returnPercentFor('buy', 100, 110)).toBeCloseTo(10)
    expect(returnPercentFor('sell', 100, 110)).toBeCloseTo(-10)

    const open = queryEventTradeDetail({ recordId: 'r-open', asOf: '2026-12-24T02:00:00.000Z' })
    expect(open.state).toBe('available')
    if (open.state === 'available') expect(open.phase).toBe('open')
    const closed = queryEventTradeDetail({ recordId: 'r-hit', asOf: '2026-12-24T02:00:00.000Z' })
    expect(closed.state).toBe('available')
    if (closed.state === 'available') {
      expect(closed.phase).toBe('closed')
      expect(closed.review?.exitPrice).toBe(110)
    }
    expect(queryEventTradeDetail({ recordId: 'nope' })).toEqual({ state: 'unavailable', reason: 'not-found' })
  })
})
