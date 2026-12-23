import { afterEach, describe, expect, it } from 'vitest'

import type { EventHandoffRecord, LeadHandoffRecord } from '../contracts/monkeyHandoff'

import { createEventTradeSqliteStore } from '../store/eventTradeStore'
import { configureEventTradeStore } from './readModels'
import {
  configureMonkeyHandoffReadPort,
  configureMonkeyHandoffStore,
  queryMonkeyHandoffQueues,
  receiveMonkeyHandoffs
} from './monkeyHandoffReceiver'

const NOW = '2026-12-24T01:00:00.000Z'

function event(overrides: Partial<EventHandoffRecord> = {}): EventHandoffRecord {
  return {
    handoffId: 'h-nvda',
    handoffKind: 'event',
    eventKey: 'monkey:h-nvda',
    title: '英伟达 · CEO 黄仁勋复职',
    subject: '英伟达',
    firstSeenAt: '2026-12-24T00:50:00.000Z',
    dataCutoff: '2026-12-24T00:57:00.000Z',
    affectedInstruments: [{ symbol: 'NVDA', kind: 'equity' }],
    revision: 1,
    createdAt: '2026-12-24T00:50:00.000Z',
    updatedAt: '2026-12-24T00:58:00.000Z',
    deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'handoff' },
    messageId: 'm-1',
    type: 'personnel',
    confirmation: 'official',
    confirmedAt: '2026-12-24T00:58:00.000Z',
    magnitude: 'high',
    sensitivity: 'high',
    sources: [{ name: '公司公告', sourceId: 'official' }],
    gaps: [],
    handoffDecision: 'handoff',
    ...overrides
  }
}

function lead(overrides: Partial<LeadHandoffRecord> = {}): LeadHandoffRecord {
  return {
    handoffId: 'lead-news',
    handoffKind: 'lead',
    eventKey: 'monkey:lead-news',
    title: '未确认新闻',
    firstSeenAt: '2026-12-24T00:40:00.000Z',
    dataCutoff: '2026-12-24T00:45:00.000Z',
    affectedInstruments: [{ symbol: 'BTC', kind: 'crypto' }],
    revision: 1,
    createdAt: '2026-12-24T00:40:00.000Z',
    updatedAt: '2026-12-24T00:45:00.000Z',
    deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'lead' },
    sourceKind: 'news',
    sourceRef: { itemId: 'item-1' },
    reason: '可能影响价格交易',
    ...overrides
  }
}

function setup(pages: { events: () => EventHandoffRecord[]; leads: () => LeadHandoffRecord[] }) {
  const store = createEventTradeSqliteStore(':memory:')
  configureEventTradeStore(store)
  configureMonkeyHandoffStore(store)
  configureMonkeyHandoffReadPort({
    queryMonkeyHandoffEvents: async () => ({ items: pages.events() }),
    queryMonkeyHandoffLeads: async () => ({ items: pages.leads() })
  })
  return store
}

afterEach(() => {
  configureMonkeyHandoffReadPort(undefined)
  configureMonkeyHandoffStore(undefined)
  configureEventTradeStore(undefined)
})

describe('申猴交接接收端（event / lead 分流与触发）', () => {
  it('event 过门槛 → 触发一次；lead 三种 sourceKind 全进线索队列、零触发、不落判断记录', async () => {
    const store = setup({
      events: () => [
        event(),
        event({ handoffId: 'pending', eventKey: 'monkey:pending', handoffDecision: 'pending', confirmation: 'rumor', confirmedAt: null }),
        event({ handoffId: 'not', eventKey: 'monkey:not', handoffDecision: 'not-handoff', reasonCode: 'low-impact' })
      ],
      leads: () => [
        lead({ handoffId: 'lead-news', eventKey: 'monkey:lead-news', sourceKind: 'news' }),
        lead({ handoffId: 'lead-hot', eventKey: 'monkey:lead-hot', sourceKind: 'hot-topic', sourceRef: { topic: 't', rank: 1 } }),
        lead({ handoffId: 'lead-x', eventKey: 'monkey:lead-x', sourceKind: 'x-post', sourceRef: { handle: '@a' } })
      ]
    })
    const view = await receiveMonkeyHandoffs({ now: NOW })
    expect(view.state).toBe('available')
    if (view.state !== 'available') return
    expect(view.triggerRequests.map((request) => request.eventKey)).toEqual(['monkey:h-nvda'])
    expect(view.triggerRequests[0]!.instruments).toEqual(['NVDA'])
    expect(view.eventQueue.map((item) => item.eventKey)).toEqual(['monkey:h-nvda'])
    expect(view.eventQueue[0]!.status).toBe('triggered')
    expect(view.leadQueue.map((item) => item.sourceKind).sort()).toEqual(['hot-topic', 'news', 'x-post'])
    expect(view.leadQueue.every((item) => item.status === 'lead-observed' && item.confirmation === null)).toBe(true)
    // lead / pending / not-handoff 都不产生判断记录
    expect(store.readRevisions()).toEqual([])
    expect(view.eventQueue.some((item) => item.eventKey === 'monkey:pending' || item.eventKey === 'monkey:not')).toBe(false)
  })

  it('同一 eventKey 幂等：后续更新 / 重复读到同一事件不重复触发，事件工作仍只有一条', async () => {
    let current = [event()]
    const store = setup({ events: () => current, leads: () => [] })
    const first = await receiveMonkeyHandoffs({ now: NOW })
    expect(first.state === 'available' && first.triggerRequests.length).toBe(1)
    current = [event({ revision: 2, dataCutoff: '2026-12-24T01:20:00.000Z', sources: [{ name: '公司公告' }, { name: '监管文件' }] })]
    const second = await receiveMonkeyHandoffs({ now: '2026-12-24T01:25:00.000Z' })
    expect(second.state === 'available' && second.triggerRequests.length).toBe(0)
    if (second.state === 'available') {
      expect(second.eventQueue).toHaveLength(1)
      expect(second.eventQueue[0]!.status).toBe('triggered')
      expect(second.eventQueue[0]!.triggeredAt).toBe(NOW)
      expect(second.eventQueue[0]!.dataCutoff).toBe('2026-12-24T01:20:00.000Z')
    }
    expect(store.listEventWorks()).toHaveLength(1)
  })

  it('线索升 event：同一 eventKey 的 lead 先观察，确认后转 event 只触发一次', async () => {
    let currentEvents: EventHandoffRecord[] = []
    let currentLeads: LeadHandoffRecord[] = [lead({ eventKey: 'monkey:h-nvda' })]
    const store = setup({ events: () => currentEvents, leads: () => currentLeads })
    const observed = await receiveMonkeyHandoffs({ now: NOW })
    expect(observed.state === 'available' && observed.triggerRequests).toHaveLength(0)
    expect(observed.state === 'available' && observed.leadQueue).toHaveLength(1)
    currentEvents = [event({ handoffId: 'h-nvda', eventKey: 'monkey:h-nvda', confirmation: 'multi-source', confirmedAt: '2026-12-24T01:10:00.000Z' })]
    currentLeads = []
    const upgraded = await receiveMonkeyHandoffs({ now: '2026-12-24T01:12:00.000Z' })
    expect(upgraded.state === 'available' && upgraded.triggerRequests).toHaveLength(1)
    if (upgraded.state === 'available') {
      expect(upgraded.eventQueue).toHaveLength(1)
      expect(upgraded.eventQueue[0]!.status).toBe('triggered')
      expect(upgraded.leadQueue).toHaveLength(0)
    }
    const again = await receiveMonkeyHandoffs({ now: '2026-12-24T01:30:00.000Z' })
    expect(again.state === 'available' && again.triggerRequests).toHaveLength(0)
    expect(store.readRevisions()).toEqual([])
  })

  it('门槛不过 → 背景事件（不触发）：rumor / 低影响 / 池外；池内+池外只交池内交集', async () => {
    const store = setup({
      events: () => [
        event({ handoffId: 'rumor', eventKey: 'monkey:rumor', confirmation: 'rumor', confirmedAt: null }),
        event({ handoffId: 'low', eventKey: 'monkey:low', magnitude: 'medium', sensitivity: 'medium' }),
        event({ handoffId: 'outer', eventKey: 'monkey:outer', affectedInstruments: [{ symbol: 'AMD', kind: 'equity' }] }),
        event({ handoffId: 'mix', eventKey: 'monkey:mix', affectedInstruments: [{ symbol: 'NVDA', kind: 'equity' }, { symbol: 'AMD', kind: 'equity' }] })
      ],
      leads: () => []
    })
    const view = await receiveMonkeyHandoffs({ now: NOW })
    expect(view.state).toBe('available')
    if (view.state !== 'available') return
    expect(view.triggerRequests.map((request) => request.eventKey)).toEqual(['monkey:mix'])
    const byKey = new Map(view.eventQueue.map((item) => [item.eventKey, item]))
    expect(byKey.get('monkey:rumor')!.blockedReason).toBe('unconfirmed')
    expect(byKey.get('monkey:low')!.blockedReason).toBe('low-impact')
    expect(byKey.get('monkey:outer')!.blockedReason).toBe('no-eligible-instrument')
    expect(byKey.get('monkey:outer')!.outOfPool).toEqual(['AMD'])
    expect(byKey.get('monkey:mix')!.outOfPool).toEqual(['AMD'])
    expect(byKey.get('monkey:mix')!.eligibleInstruments).toEqual(['NVDA'])
    expect(store.readRevisions()).toEqual([])
  })

  it('读口未接线 / 读失败是 unavailable，不是空态；query 读已落库队列', async () => {
    const store = createEventTradeSqliteStore(':memory:')
    configureEventTradeStore(store)
    configureMonkeyHandoffStore(store)
    configureMonkeyHandoffReadPort(undefined)
    expect(await receiveMonkeyHandoffs({ now: NOW })).toEqual({ state: 'unavailable', reason: 'not-wired' })
    configureMonkeyHandoffReadPort({ queryMonkeyHandoffEvents: async () => { throw new Error('x') }, queryMonkeyHandoffLeads: async () => ({ items: [] }) })
    const failed = await receiveMonkeyHandoffs({ now: NOW })
    expect(failed.state).toBe('unavailable')
    configureMonkeyHandoffReadPort({
      queryMonkeyHandoffEvents: async () => ({ items: [event()] }),
      queryMonkeyHandoffLeads: async () => ({ items: [] })
    })
    const received = await receiveMonkeyHandoffs({ now: NOW })
    expect(received.state).toBe('available')
    configureMonkeyHandoffReadPort({})
    expect(await receiveMonkeyHandoffs({ now: NOW })).toEqual({ state: 'unavailable', reason: 'not-wired' })
    const queues = queryMonkeyHandoffQueues({ asOf: NOW })
    expect(queues.state).toBe('available')
    if (queues.state === 'available') expect(queues.eventQueue).toHaveLength(1)
  })
})
