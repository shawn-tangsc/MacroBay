import { describe, expect, it } from 'vitest'

import {
  MONKEY_HANDOFF_EVENT_SCHEMA_VERSION,
  MONKEY_HANDOFF_EVENT_TOPIC,
  MONKEY_HANDOFF_INSTRUMENT_POOL,
  defaultHandoffDeliveries,
  isMonkeyHandoffInPool,
  monkeyHandoffEventKeyOf,
  type EventHandoffWrite,
  type LeadHandoffWrite
} from '../contracts/monkeyHandoff'
import { createIntelligenceEventPublisher } from '../application/intelligenceEventPublisher'
import { createMonkeyHandoffStore } from './monkeyHandoffStore'

const eventWrite = (overrides: Partial<EventHandoffWrite> = {}): EventHandoffWrite => ({
  handoffId: 'story-1',
  handoffKind: 'event',
  messageId: 'item-1',
  title: 'Binance lists new perpetual contract',
  type: 'corporate-action',
  confirmation: 'rumor',
  confirmedAt: null,
  firstSeenAt: '2026-12-24T01:00:00.000Z',
  dataCutoff: '2026-12-24T01:05:00.000Z',
  magnitude: 'high',
  sensitivity: 'high',
  affectedInstruments: [{ symbol: 'BTC', kind: 'crypto' }],
  sources: [{ name: 'CoinDesk', sourceId: 'coindesk-rss' }],
  gaps: ['single source'],
  handoffDecision: 'pending',
  ...overrides
})

const leadWrite = (overrides: Partial<LeadHandoffWrite> = {}): LeadHandoffWrite => ({
  handoffId: 'hot:fed-rate',
  handoffKind: 'lead',
  sourceKind: 'hot-topic',
  sourceRef: { topicTag: '#Fed', rank: 1, discussingCount: 417, capturedAt: '2026-12-24T01:00:00.000Z' },
  title: '美联储利率话题',
  reason: '可能影响 BTC 与美股定价',
  firstSeenAt: '2026-12-24T01:00:00.000Z',
  dataCutoff: '2026-12-24T01:05:00.000Z',
  affectedInstruments: [{ symbol: 'BTC', kind: 'crypto' }],
  ...overrides
})

describe('monkey handoff contract', () => {
  it('pool is the fixed closed set and helpers are pure', () => {
    expect(MONKEY_HANDOFF_INSTRUMENT_POOL.map((entry) => entry.symbol)).toEqual([
      'BTC', 'ETH', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'QQQ', 'SPY'
    ])
    expect(isMonkeyHandoffInPool('btc', 'crypto')).toBe(true)
    expect(isMonkeyHandoffInPool('BTC', 'equity')).toBe(false)
    expect(isMonkeyHandoffInPool('DOGE', 'crypto')).toBe(false)
    expect(monkeyHandoffEventKeyOf('story-1')).toBe('monkey:story-1')
    expect(defaultHandoffDeliveries({ handoffKind: 'event', handoffDecision: 'handoff' }).chenlong).toBe('handoff')
    expect(defaultHandoffDeliveries({ handoffKind: 'lead' }).chenlong).toBe('lead')
    expect(MONKEY_HANDOFF_EVENT_TOPIC).toBe('intelligence.monkey.handoff')
    expect(MONKEY_HANDOFF_EVENT_SCHEMA_VERSION).toBe(1)
  })
})

describe('monkeyHandoffStore', () => {
  it('event upsert is idempotent by eventKey: confirmation upgrade sets confirmedAt once, appends sources, bumps revision', () => {
    let now = '2026-12-24T01:10:00.000Z'
    const store = createMonkeyHandoffStore(':memory:', { now: () => now })
    const pending = store.upsert(eventWrite())
    expect(pending.handoffKind).toBe('event')
    expect(pending).toMatchObject({
      eventKey: 'monkey:story-1', revision: 1, confirmedAt: null, handoffDecision: 'pending',
      firstSeenAt: '2026-12-24T01:00:00.000Z', createdAt: '2026-12-24T01:10:00.000Z'
    })
    if (pending.handoffKind !== 'event') throw new Error('expected event')
    expect(store.queryEvents()).toEqual({ items: [] })
    expect(store.queryLeadsFiltered({}, () => true)).toEqual({ items: [] })

    now = '2026-12-24T02:10:00.000Z'
    const handed = store.upsert(eventWrite({
      confirmation: 'official',
      handoffDecision: 'handoff',
      sources: [{ name: 'Binance', sourceId: 'binance-announcements', url: 'https://www.binance.com/x' }],
      gaps: []
    }))
    expect(handed).toMatchObject({
      eventKey: 'monkey:story-1', revision: 2, confirmation: 'official',
      confirmedAt: '2026-12-24T02:10:00.000Z', handoffDecision: 'handoff',
      firstSeenAt: '2026-12-24T01:00:00.000Z', createdAt: '2026-12-24T01:10:00.000Z',
      updatedAt: '2026-12-24T02:10:00.000Z'
    })
    if (handed.handoffKind !== 'event') throw new Error('expected event')
    expect(handed.sources.map((source) => source.name)).toEqual(['CoinDesk', 'Binance'])
    expect(handed.gaps).toEqual([])

    now = '2026-12-24T03:10:00.000Z'
    const updated = store.upsert(eventWrite({
      confirmation: 'multi-source',
      handoffDecision: 'handoff',
      firstSeenAt: '2026-12-24T00:00:00.000Z',
      sources: [{ name: 'Reuters', sourceId: 'reuters' }]
    }))
    if (updated.handoffKind !== 'event') throw new Error('expected event')
    // confirmedAt 只首次达 official/multi-source 写一次；firstSeenAt 不变；sources 追加。
    expect(updated.confirmedAt).toBe('2026-12-24T02:10:00.000Z')
    expect(updated.firstSeenAt).toBe('2026-12-24T01:00:00.000Z')
    expect(updated.revision).toBe(3)
    expect(updated.sources.map((source) => source.name)).toEqual(['CoinDesk', 'Binance', 'Reuters'])
    const page = store.queryEvents()
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.eventKey).toBe('monkey:story-1')
    // pending / not-handoff 永不从 event 读口出现。
    expect(store.upsert(eventWrite({
      handoffId: 'story-low', handoffDecision: 'not-handoff', reasonCode: 'low-impact',
      confirmation: 'rumor', confirmedAt: null
    })).handoffKind).toBe('event')
    expect(store.queryEvents().items.map((item) => item.handoffId)).toEqual(['story-1'])
  })

  it('lead is separate from event: lead read port only returns leads, no confirmation/decision fields, default delivery lead', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => '2026-12-24T01:10:00.000Z' })
    const lead = store.upsert(leadWrite())
    expect(lead.handoffKind).toBe('lead')
    expect(lead).not.toHaveProperty('confirmation')
    expect(lead).not.toHaveProperty('handoffDecision')
    expect(lead.deliveries.chenlong).toBe('lead')
    expect(store.queryLeadsFiltered({}, () => true).items.map((item) => item.handoffId)).toEqual(['hot:fed-rate'])
    expect(store.queryEvents().items).toEqual([])
    // 未确认新闻 lead 可原地升 event；热点 / X 帖 key 不同不自动升级（同 handoffId 也拒绝）。
    const newsLead = store.upsert(leadWrite({
      handoffId: 'story-news', sourceKind: 'news', sourceRef: { itemId: 'item-9' }
    }))
    expect(newsLead.handoffKind).toBe('lead')
    const upgraded = store.upsert(eventWrite({ handoffId: 'story-news', handoffDecision: 'handoff', confirmation: 'official' }))
    expect(upgraded.handoffKind).toBe('event')
    expect(store.queryLeadsFiltered({}, () => true).items.map((item) => item.handoffId)).toEqual(['hot:fed-rate'])
    expect(store.queryEvents().items.map((item) => item.handoffId)).toEqual(['story-news'])
    expect(() => store.upsert(eventWrite({ handoffId: 'hot:fed-rate', handoffDecision: 'handoff', confirmation: 'official' })))
      .toThrow('monkey-handoff-lead-cannot-upgrade-outside-news')
    expect(() => store.upsert(leadWrite({ handoffId: 'story-news', sourceKind: 'news', sourceRef: { itemId: 'item-9' } })))
      .toThrow('monkey-handoff-event-cannot-downgrade')
  })

  it('rejects lead with event fields, out-of-pool instruments, and malformed event fields', () => {
    const store = createMonkeyHandoffStore(':memory:')
    expect(() => store.upsert({
      ...leadWrite(),
      confirmation: 'official'
    } as unknown as LeadHandoffWrite)).toThrow('monkey-handoff-lead-has-event-field:confirmation')
    expect(() => store.upsert(eventWrite({
      affectedInstruments: [{ symbol: 'DOGE', kind: 'crypto' }]
    }))).toThrow('monkey-handoff-instrument-out-of-pool:DOGE')
    expect(() => store.upsert(eventWrite({ title: '' }))).toThrow('monkey-handoff-invalid-title')
    expect(() => store.upsert(eventWrite({ confirmation: 'rumor', confirmedAt: null, handoffDecision: 'pending' }))).not.toThrow()
  })

  it('paginates by (updatedAt, eventKey) cursor and filters updatedSince/asOf', () => {
    let now = '2026-12-24T01:00:00.000Z'
    const store = createMonkeyHandoffStore(':memory:', { now: () => now })
    for (const id of ['hot:a', 'hot:b', 'hot:c']) {
      store.upsert(leadWrite({ handoffId: id }))
      now = new Date(Date.parse(now) + 60_000).toISOString()
    }
    const first = store.queryLeadsFiltered({ limit: 2 }, () => true)
    expect(first.items.map((item) => item.handoffId)).toEqual(['hot:a', 'hot:b'])
    expect(first.nextCursor).toEqual({ updatedAt: '2026-12-24T01:01:00.000Z', eventKey: 'monkey:hot:b' })
    const second = store.queryLeadsFiltered({ limit: 2, cursor: first.nextCursor }, () => true)
    expect(second.items.map((item) => item.handoffId)).toEqual(['hot:c'])
    expect(second.nextCursor).toBeUndefined()
    expect(store.queryLeadsFiltered({ updatedSince: '2026-12-24T01:01:00.000Z' }, () => true).items.map((item) => item.handoffId))
      .toEqual(['hot:b', 'hot:c'])
    expect(store.queryLeadsFiltered({ asOf: '2026-12-24T01:01:00.000Z' }, () => true).items.map((item) => item.handoffId))
      .toEqual(['hot:a', 'hot:b'])
  })

  it('prunes events older than 30 days and leads older than 7 days, bounded per run', () => {
    let now = '2026-12-01T00:00:00.000Z'
    const store = createMonkeyHandoffStore(':memory:', { now: () => now })
    store.upsert(eventWrite({ handoffId: 'story-old', handoffDecision: 'handoff', confirmation: 'official' }))
    now = '2026-12-24T00:00:00.000Z'
    store.upsert(leadWrite({ handoffId: 'hot:old' }))
    now = '2026-12-31T00:00:00.000Z'
    store.upsert(leadWrite({ handoffId: 'hot:fresh' }))
    const result = store.pruneMonkeyHandoffs({ atMs: Date.parse('2026-12-31T12:00:00.000Z') })
    expect(result).toEqual({ deleted: 2, capped: false })
    expect(store.queryLeadsFiltered({}, () => true).items.map((item) => item.handoffId)).toEqual(['hot:fresh'])
    expect(store.queryEvents().items).toEqual([])
  })

  it('event publisher emits the intelligence.monkey.handoff pointer with revision idempotency key', async () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => '2026-12-24T01:10:00.000Z' })
    const event = store.upsert(eventWrite({ handoffDecision: 'handoff', confirmation: 'official' }))
    const lead = store.upsert(leadWrite())
    const publishDurably = async (envelope: Record<string, unknown>): Promise<void> => {
      calls.push(envelope)
    }
    const calls: Array<Record<string, unknown>> = []
    const publisher = createIntelligenceEventPublisher({ publishDurably } as never, 'crypto')
    await publisher.publishMonkeyHandoff(event)
    await publisher.publishMonkeyHandoff(lead)
    expect(calls[0]).toMatchObject({
      topic: 'intelligence.monkey.handoff',
      schemaVersion: 1,
      idempotencyKey: 'crypto:monkey.handoff:monkey:story-1:r1',
      payload: {
        handoffId: 'story-1', eventKey: 'monkey:story-1', handoffKind: 'event',
        handoffDecision: 'handoff', revision: 1, updatedAt: '2026-12-24T01:10:00.000Z'
      }
    })
    expect(calls[1]).toMatchObject({
      topic: 'intelligence.monkey.handoff',
      idempotencyKey: 'crypto:monkey.handoff:monkey:hot:fed-rate:r1',
      payload: { handoffId: 'hot:fed-rate', handoffKind: 'lead', revision: 1 }
    })
    expect(calls[1]?.payload).not.toHaveProperty('handoffDecision')
  })

  it('queryLeadsFiltered 先过滤再分页：被过滤的 x-post 不占页内条数，游标指向最后返回项', () => {
    let now = '2026-12-24T01:00:00.000Z'
    const store = createMonkeyHandoffStore(':memory:', { now: () => now })
    const add = (handoffId: string) => {
      store.upsert(leadWrite({ handoffId }))
      now = new Date(Date.parse(now) + 60_000).toISOString()
    }
    add('hot:a')
    add('x-post:drop')
    add('hot:b')
    add('x-post:keep')
    add('hot:c')
    const keep = (record: { handoffId: string }) => record.handoffId !== 'x-post:drop'
    const first = store.queryLeadsFiltered({ limit: 2 }, keep)
    expect(first.items.map((item) => item.handoffId)).toEqual(['hot:a', 'hot:b'])
    const second = store.queryLeadsFiltered({ limit: 2, cursor: first.nextCursor }, keep)
    expect(second.items.map((item) => item.handoffId)).toEqual(['x-post:keep', 'hot:c'])
    expect(second.nextCursor).toBeUndefined()
    // 全部被过滤时返回空页且无游标（不画成「还有下一页」）。
    expect(store.queryLeadsFiltered({ limit: 10 }, () => false)).toEqual({ items: [] })
  })

  it('deleteLeadByEventKey 只删 lead：同库 event 行不动，event key 不被删', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => '2026-12-24T01:10:00.000Z' })
    store.upsert(eventWrite({ handoffDecision: 'handoff', confirmation: 'official' }))
    store.upsert(leadWrite({ handoffId: 'x-post:p1', sourceKind: 'x-post', sourceRef: { handle: '@hasufl', postId: 'p1' } }))
    expect(store.queryLeadsFiltered({}, () => true).items.map((item) => item.handoffId)).toEqual(['x-post:p1'])
    expect(store.queryEvents().items.map((item) => item.handoffId)).toEqual(['story-1'])

    const deleted = store.deleteLeadByEventKey(monkeyHandoffEventKeyOf('x-post:p1'))
    expect(deleted?.handoffId).toBe('x-post:p1')
    expect(store.queryLeadsFiltered({}, () => true)).toEqual({ items: [] })
    expect(store.deleteLeadByEventKey(monkeyHandoffEventKeyOf('x-post:p1'))).toBeUndefined()
    expect(store.deleteLeadByEventKey(monkeyHandoffEventKeyOf('story-1'))).toBeUndefined()
    expect(store.queryEvents().items.map((item) => item.handoffId)).toEqual(['story-1'])
  })

  it('queryLeads 已移除：lead 只走 queryLeadsFiltered（辰龙读口先过滤再分页）；event 读口保留', () => {
    const store = createMonkeyHandoffStore(':memory:')
    expect('queryLeads' in store).toBe(false)
    expect(typeof store.queryLeadsFiltered).toBe('function')
    expect(typeof store.queryEvents).toBe('function')
  })

  it('pending/not-handoff event 可被同键 news lead 替换；非 news lead 与已 handoff 仍拒；deliveries.chenlong 按本次派生', () => {
    const store = createMonkeyHandoffStore(':memory:', { now: () => '2026-12-24T01:10:00.000Z' })
    const pending = store.upsert(eventWrite({ handoffId: 'story-pending' }))
    expect(pending.handoffKind).toBe('event')
    const replaced = store.upsert(leadWrite({
      handoffId: 'story-pending', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-1' }
    }))
    expect(replaced.handoffKind).toBe('lead')
    expect(replaced.revision).toBe(2)
    expect(replaced.deliveries).toEqual({ reader: 'delivered', yishe: 'delivered', chenlong: 'lead' })
    expect(store.queryEvents().items).toEqual([])

    store.upsert(eventWrite({ handoffId: 'story-not', handoffDecision: 'not-handoff', reasonCode: 'low-impact' }))
    expect(store.upsert(leadWrite({
      handoffId: 'story-not', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-2' }
    })).handoffKind).toBe('lead')

    // 非 news lead 仍不能替换未交付 event；已 handoff 的 event 也不能降级。
    store.upsert(eventWrite({ handoffId: 'story-hot' }))
    expect(() => store.upsert(leadWrite({ handoffId: 'story-hot', sourceKind: 'hot-topic' })))
      .toThrow('monkey-handoff-event-cannot-downgrade')
    store.upsert(eventWrite({ handoffId: 'story-handoff', confirmation: 'official', handoffDecision: 'handoff' }))
    expect(() => store.upsert(leadWrite({
      handoffId: 'story-handoff', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-3' }
    }))).toThrow('monkey-handoff-event-cannot-downgrade')

    // lead → event：chenlong 按本次 decision 重算（不沿用旧 lead），reader/yishe 保持旧值。
    store.upsert(leadWrite({
      handoffId: 'story-up', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-4' },
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'lead' }
    }))
    const upgraded = store.upsert(eventWrite({
      handoffId: 'story-up', confirmation: 'official', handoffDecision: 'handoff'
    }))
    expect(upgraded).toMatchObject({
      handoffKind: 'event', handoffDecision: 'handoff',
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'handoff' }
    })
    store.upsert(leadWrite({
      handoffId: 'story-up-low', sourceKind: 'news', sourceRef: { kind: 'news', itemId: 'item-5' }
    }))
    const exited = store.upsert(eventWrite({
      handoffId: 'story-up-low', confirmation: 'official', handoffDecision: 'not-handoff', reasonCode: 'low-impact'
    }))
    expect(exited).toMatchObject({
      handoffKind: 'event', handoffDecision: 'not-handoff',
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'not-handoff' }
    })
  })
})
