import { describe, expect, it, vi } from 'vitest'

import type { BloggerFeedView } from '../contracts/bloggerPosts'
import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import {
  judgeBloggerPostLeads,
  judgeHotTopicLeads,
  type MonkeyLeadAskPort
} from './monkeyLeadWiring'

const NOW = () => '2026-12-24T13:00:00.000Z'

function topic(overrides: Partial<SquareHotTopicTopicState> = {}): SquareHotTopicTopicState {
  return {
    slug: 'btcbottom',
    topicTag: '#BTCBottom',
    topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom',
    rank: 1,
    discussingCount: 100,
    firstSeenAt: '2026-12-24T10:00:00.000Z',
    lastSeenAt: '2026-12-24T12:30:00.000Z',
    seenCount: 3,
    classifyState: 'classified',
    interpretedState: 'done',
    classificationJson: JSON.stringify({ marketInfo: true }),
    ...overrides
  }
}

function feed(overrides: Partial<BloggerFeedView> = {}): BloggerFeedView {
  return {
    state: 'available',
    asOf: '2026-12-24T12:50:00.000Z',
    generatedAt: '2026-12-24T12:50:00.000Z',
    items: [
      {
        id: 'status-1',
        handle: 'ki_young_ju',
        postedAt: '2026-12-24T11:00:00.000Z',
        url: 'https://x.com/ki_young_ju/status/status-1',
        text: 'BTC 现货 ETF 今天净流入创月内新高，我倾向于短线偏多。',
        textState: 'available'
      }
    ],
    ...overrides
  } as BloggerFeedView
}

function setup() {
  const handoffStore = createMonkeyHandoffStore(':memory:')
  const judgmentStore = createMonkeyLeadJudgmentStore(':memory:')
  const upsertHandoff = vi.fn(async (input: Parameters<typeof handoffStore.upsert>[0]) => handoffStore.upsert(input))
  return { handoffStore, judgmentStore, upsertHandoff }
}

describe('monkeyLeadWiring: 热点 lead 判定', () => {
  it('可能影响 → 写 hot:<slug> 的 lead 记录（sourceKind/sourceRef/reason/池内标的），不写 event 字段', async () => {
    const { handoffStore, judgmentStore, upsertHandoff } = setup()
    const ask: MonkeyLeadAskPort = async () => ({ ok: true, text: 'affects=是 | 比特币现货 ETF 流入会改变现货定价\ninstruments=BTC,AMD' })

    const summary = await judgeHotTopicLeads({
      topics: [topic()],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })

    expect(summary).toEqual({ judged: 1, leads: 1, skipped: 0 })
    const leads = handoffStore.queryLeads()
    expect(leads.items).toHaveLength(1)
    const lead = leads.items[0]!
    expect(lead.handoffKind).toBe('lead')
    expect(lead.handoffId).toBe('hot:btcbottom')
    expect(lead.eventKey).toBe('monkey:hot:btcbottom')
    if (lead.handoffKind !== 'lead') throw new Error('unreachable')
    expect(lead.sourceKind).toBe('hot-topic')
    expect(lead.sourceRef).toMatchObject({
      topicTag: '#BTCBottom',
      rank: 1,
      discussingCount: 100,
      capturedAt: '2026-12-24T12:30:00.000Z'
    })
    expect(lead.reason).toContain('ETF')
    expect(lead.affectedInstruments.map((entry) => entry.symbol)).toEqual(['BTC'])
    expect(lead.gaps).toEqual(['池外标的：AMD'])
    expect(lead.deliveries.chenlong).toBe('lead')
    // lead 不进辰龙事件读口。
    expect(handoffStore.queryEvents().items).toHaveLength(0)
  })

  it('同一话题同一讨论数不重判；讨论数翻倍才重判并更新同一条记录', async () => {
    const { judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=是 | 理由\ninstruments=ETH' }))
    const run = (discussingCount: number) => judgeHotTopicLeads({
      topics: [topic({ discussingCount })],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })

    await run(100)
    const second = await run(100)
    expect(second).toEqual({ judged: 0, leads: 0, skipped: 1 })
    expect(ask).toHaveBeenCalledTimes(1)

    const third = await run(250)
    expect(third).toEqual({ judged: 1, leads: 1, skipped: 0 })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(upsertHandoff).toHaveBeenCalledTimes(2)
  })

  it('不影响 → 不写交接记录，但判定记录留下（下次跳过）', async () => {
    const { handoffStore, judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=否 | 只是讨论热度\ninstruments=' }))
    const summary = await judgeHotTopicLeads({
      topics: [topic()],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(summary).toEqual({ judged: 1, leads: 0, skipped: 0 })
    expect(handoffStore.queryLeads().items).toHaveLength(0)
    expect(judgmentStore.get('hot:btcbottom')).toMatchObject({ affects: false, contentSig: 'discussing=100' })
    const again = await judgeHotTopicLeads({
      topics: [topic()],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(again.skipped).toBe(1)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('模型没判出来（形状不合格）→ 不写记录，下一轮会再试', async () => {
    const { judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: '我觉得还行' }))
    const first = await judgeHotTopicLeads({
      topics: [topic()],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(first).toEqual({ judged: 0, leads: 0, skipped: 0 })
    expect(judgmentStore.get('hot:btcbottom')).toBeUndefined()
    await judgeHotTopicLeads({
      topics: [topic()],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('无市场信息的热点（marketInfo=false）不判 lead、不交辰龙', async () => {
    const { handoffStore, judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=是 | 不该问\ninstruments=BTC' }))
    const summary = await judgeHotTopicLeads({
      topics: [topic({ classificationJson: JSON.stringify({ marketInfo: false }) })],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(summary).toEqual({ judged: 0, leads: 0, skipped: 1 })
    expect(ask).not.toHaveBeenCalled()
    expect(upsertHandoff).not.toHaveBeenCalled()
    expect(handoffStore.queryLeads().items).toHaveLength(0)
  })

  it('未判 marketInfo 的热点也暂不判 lead（等补判后再定）', async () => {
    const { judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=是 | 不该问\ninstruments=BTC' }))
    const summary = await judgeHotTopicLeads({
      topics: [topic({ classificationJson: undefined })],
      capturedAt: '2026-12-24T12:30:00.000Z',
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(summary).toEqual({ judged: 0, leads: 0, skipped: 1 })
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('monkeyLeadWiring: 博主帖 lead 判定', () => {
  it('可能影响 → 写 x-post:<id> 的 lead（@handle / 原帖链接 / 时间 / 摘要 / 理由）', async () => {
    const { handoffStore, judgmentStore, upsertHandoff } = setup()
    const ask: MonkeyLeadAskPort = async () => ({ ok: true, text: 'affects=是 | ETF 流入影响现货\ninstruments=BTC,SPY' })
    const summary = await judgeBloggerPostLeads({
      feed: feed(),
      ask,
      store: judgmentStore,
      upsertHandoff,
      now: NOW
    })
    expect(summary).toEqual({ judged: 1, leads: 1, skipped: 0 })
    const lead = handoffStore.queryLeads().items[0]!
    expect(lead.handoffId).toBe('x-post:status-1')
    expect(lead.eventKey).toBe('monkey:x-post:status-1')
    if (lead.handoffKind !== 'lead') throw new Error('unreachable')
    expect(lead.sourceKind).toBe('x-post')
    expect(lead.sourceRef).toMatchObject({
      handle: '@ki_young_ju',
      url: 'https://x.com/ki_young_ju/status/status-1',
      postedAt: '2026-12-24T11:00:00.000Z'
    })
    expect(lead.title).toContain('@ki_young_ju')
    expect(lead.reason).toContain('ETF')
    expect(lead.affectedInstruments.map((entry) => entry.symbol)).toEqual(['BTC', 'SPY'])
  })

  it('每帖只判一次：不影响也留判定记录、不再重复问；文本读不到的帖子不判不记', async () => {
    const { handoffStore, judgmentStore, upsertHandoff } = setup()
    const ask = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=否 | 只是个人观点\ninstruments=' }))
    const mixed = feed({
      items: [
        {
          id: 'status-1', handle: 'ki_young_ju', postedAt: '2026-12-24T11:00:00.000Z',
          url: 'https://x.com/ki_young_ju/status/status-1', text: '只是个人观点', textState: 'available'
        },
        {
          id: 'status-2', handle: 'EmberCN', postedAt: '2026-12-24T11:30:00.000Z',
          url: 'https://x.com/EmberCN/status/status-2', text: '', textState: 'unreadable'
        }
      ]
    })
    const first = await judgeBloggerPostLeads({ feed: mixed, ask, store: judgmentStore, upsertHandoff, now: NOW })
    expect(first).toEqual({ judged: 1, leads: 0, skipped: 0 })
    expect(handoffStore.queryLeads().items).toHaveLength(0)
    expect(judgmentStore.get('x-post:status-1')?.affects).toBe(false)
    expect(judgmentStore.get('x-post:status-2')).toBeUndefined()
    expect(ask).toHaveBeenCalledTimes(1)

    const second = await judgeBloggerPostLeads({ feed: mixed, ask, store: judgmentStore, upsertHandoff, now: NOW })
    expect(second).toEqual({ judged: 0, leads: 0, skipped: 1 })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
