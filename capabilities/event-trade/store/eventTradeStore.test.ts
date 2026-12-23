import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { priceBasisFor } from '../application/assetConfig'
import type { EventTradeRevision, EventTradeReviewRecord } from '../contracts/eventTradeRecords'
import { createEventTradeSqliteStore, eventTradeStorePolicy, type EventTradeStore } from './eventTradeStore'

const dirs: string[] = []
const opened: EventTradeStore[] = []

function open(): EventTradeStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-event-trade-'))
  dirs.push(dir)
  const store = createEventTradeSqliteStore(join(dir, eventTradeStorePolicy.fileName))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function revision(recordId: string, version: number, overrides: Partial<EventTradeRevision> = {}): EventTradeRevision {
  return {
    recordId,
    version,
    eventKey: 'US.CORE_PCE.2026-12',
    eventName: '美国 · 11 月核心 PCE 年率',
    eventSourceType: 'scheduled',
    instrument: 'btc',
    instrumentKind: 'crypto-spot',
    action: 'buy',
    allocation: 'less',
    horizon: '60m',
    stop: [{ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' }],
    directionProbability: 61,
    directionProbabilityBasis: '盘口与近期读数',
    confidence: 'medium',
    confidenceBasis: '证据齐',
    basis: '依据',
    evidenceRefIds: ['ev-1'],
    why: '因为',
    priceBasis: priceBasisFor('btc')!,
    entry: { price: 90000, at: '2026-12-24T01:00:00.000Z', observedAt: '2026-12-24T01:00:00.000Z', resolution: '5m' },
    expiryDueAt: '2026-12-24T03:00:00.000Z',
    publishedAt: '2026-12-24T01:00:00.000Z',
    dataCutoff: '2026-12-24T00:55:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    marketImplied: { state: 'none' },
    ...overrides
  }
}

function review(recordId: string, version: number, overrides: Partial<EventTradeReviewRecord> = {}): EventTradeReviewRecord {
  return {
    recordId,
    version,
    attempt: 1,
    exitPrice: 90900,
    exitObservedAt: '2026-12-24T03:00:00.000Z',
    returnPercent: 1,
    outcome: 'hit',
    computedAt: '2026-12-24T03:05:00.000Z',
    ...overrides
  }
}

describe('event-trade SQLite store', () => {
  it('revision append-only 且幂等：同键重复写返回 existing 不改内容', () => {
    const store = open()
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1))).toBe('inserted')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { basis: '改了' }))).toBe('existing')
    const rows = store.readRevisions()
    expect(rows).toHaveLength(1)
    expect(rows?.[0]?.basis).toBe('依据')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 2, { basis: 'v2 依据' }))).toBe('inserted')
    expect(store.readRevisions()).toHaveLength(2)
  })

  it('review 同 (recordId, version, attempt) 幂等；非法形状写入返回 unavailable', () => {
    const store = open()
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1))).toBe('inserted')
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1, { outcome: 'miss' }))).toBe('existing')
    expect(store.readReviews()?.[0]?.outcome).toBe('hit')
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1, { attempt: 2, outcome: 'unreviewed', missingReason: 'no-bar-at-or-before' }))).toBe('inserted')
    expect(store.appendRevision(revision('', 1))).toBe('unavailable')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { expiryDueAt: 'not-a-time' }))).toBe('unavailable')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { directionProbability: 120 }))).toBe('unavailable')
  })

  it('关库后读回 undefined（读不到 ≠ 空），不抛', () => {
    const store = open()
    store.close()
    expect(store.readRevisions()).toBeUndefined()
    expect(store.readReviews()).toBeUndefined()
  })
})
