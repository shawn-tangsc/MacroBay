import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { ModuleSignal } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { itemIdOfEscalationDedupeKey } from '@capabilities/intelligence'
import { CREATE_ESCALATION_TABLE_SQL, createEscalationStore } from '@capabilities/intelligence'
import { createNewsSentimentSignalQuery } from '@capabilities/intelligence'
import { markEscalationsHandled, newsSentimentEscalationHandoff } from './newsSentimentEscalationHandoff'

/**
 * 入队之后把待升级行标成已处理（用户 2026-12-10：一条升级只入队一次）。
 *
 * 这里守的都是「标错/漏标」会出的真事故：把没入队的标了 → 那次升级永远不再尝试；
 * 把别的信号也标了 → 别的模块的信号被当成升级行；store 没接 → 崩掉整轮扫描。
 */
const window = { unit: 'buckets' as const, amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }
const entry = (dedupeKey: string, moduleId: 'news-sentiment' | 'open-interest' = 'news-sentiment'): SignalWithWindow => ({
  signal: {
    version: '1', moduleId, ruleId: moduleId === 'news-sentiment' ? 'body-missing' : 'oi-liquidation-proxy',
    asset: null, severity: 'high', observedAt: '2026-12-10T10:00:00.000Z',
    cadence: { kind: 'intraday', bucketMs: 15 * 60_000 }, values: {}, dedupeKey,
    readiness: 'available', triggerOwner: 'module-signal'
  } satisfies ModuleSignal,
  window
})

function store() {
  const markHandled = vi.fn()
  return { markHandled, store: () => ({ escalations: { markHandled } }) }
}

describe('markEscalationsHandled', () => {
  it('marks only the escalation rows, by item', () => {
    const fake = store()
    markEscalationsHandled({ store: fake.store, now: () => '2026-12-10T10:05:00.000Z' }, {
      signals: [entry('item:item-1'), entry('story:2026-12-10:item-9'), entry('item:item-2')],
      outcome: { state: 'queued' }
    })
    expect(fake.markHandled.mock.calls).toEqual([
      ['item-1', '2026-12-10T10:05:00.000Z'],
      ['item-2', '2026-12-10T10:05:00.000Z']
    ])
  })

  it('leaves the rows alone when the capability is off: nothing entered the ledger', () => {
    const fake = store()
    markEscalationsHandled({ store: fake.store, now: () => '2026-12-10T10:05:00.000Z' }, {
      signals: [entry('item:item-1')], outcome: { state: 'disabled' }
    })
    expect(fake.markHandled).not.toHaveBeenCalled()
  })

  it('warns instead of throwing when the store is not wired', () => {
    const warn = vi.fn()
    expect(() => markEscalationsHandled({ store: () => undefined, now: () => '2026-12-10T10:05:00.000Z', warn }, {
      signals: [entry('item:item-1')], outcome: { state: 'queued' }
    })).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('store unavailable'))
  })

  it('keeps the dedupe-key format knowledge in one place', () => {
    expect(itemIdOfEscalationDedupeKey('item:item-rss:guid:1')).toBe('item-rss:guid:1')
    expect(itemIdOfEscalationDedupeKey('story:2026-12-10:item-9')).toBeUndefined()
    expect(itemIdOfEscalationDedupeKey('item:')).toBeUndefined()
  })

  it('exposes a one-line factory for the assembly', () => {
    const fake = store()
    const handoff = newsSentimentEscalationHandoff(fake.store, () => '2026-12-10T10:05:00.000Z')
    handoff({ signals: [entry('item:item-1')], outcome: { state: 'queued' } })
    expect(fake.markHandled).toHaveBeenCalledWith('item-1', '2026-12-10T10:05:00.000Z')
  })

  it('end to end: a row disappears from the next scan once its batch was queued', async () => {
    // 真表 + 真扫描口：这一条是「一条升级只入队一次」的整条证据，不是三个 mock 各自通过。
    const db = new DatabaseSync(':memory:')
    db.exec(CREATE_ESCALATION_TABLE_SQL)
    const escalations = createEscalationStore(db)
    escalations.record({
      itemId: 'item-1', publishedAt: '2026-12-10T10:00:00.000Z',
      reason: 'body-missing', bodyChars: 0, bodyState: 'too-short', now: '2026-12-10T10:01:00.000Z'
    })
    const query = createNewsSentimentSignalQuery({
      readRecent: () => [],
      readBaseline: () => '2026-12-01T00:00:00.000Z',
      readEscalations: (limit) => escalations.listPending(limit)
    })
    const first = await query.query({ asOf: '2026-12-10T10:05:00.000Z' })
    expect(first).toHaveLength(1)

    markEscalationsHandled({ store: () => ({ escalations }), now: () => '2026-12-10T10:06:00.000Z' }, {
      signals: first, outcome: { state: 'queued' }
    })

    // 下一轮：不是「出现但判 duplicate」，而是**根本不再出现**。
    expect(await query.query({ asOf: '2026-12-10T10:20:00.000Z' })).toHaveLength(0)
    db.close()
  })
})
