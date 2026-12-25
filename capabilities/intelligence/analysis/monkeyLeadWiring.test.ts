import { describe, expect, it, vi } from 'vitest'

import type { BloggerFeedView } from '../contracts/bloggerPosts'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { hasPendingBloggerLead, judgeBloggerPostLeads, type MonkeyLeadAskPort } from './monkeyLeadWiring'

const NOW = () => '2026-12-24T13:00:00.000Z'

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

describe('monkeyLeadWiring: 博主帖内部 lead 判定（供每日摘要，不进辰龙读口）', () => {
  it('待判帖判据唯一：只把 available 非空正文且未判的帖子算待判（unreadable/空/已判不算）', () => {
    const { judgmentStore } = setup()
    const available = feed()
    if (available.state !== 'available') throw new Error('expected available feed')
    const item = available.items[0]!
    expect(hasPendingBloggerLead(available, judgmentStore)).toBe(true)
    expect(hasPendingBloggerLead(feed({
      items: [{ ...item, text: '  ' }]
    }), judgmentStore)).toBe(false)
    expect(hasPendingBloggerLead(feed({
      items: [{ ...item, textState: 'unreadable' }]
    }), judgmentStore)).toBe(false)
    expect(hasPendingBloggerLead({ ...feed(), state: 'empty', cause: 'no-posts' } as BloggerFeedView, judgmentStore)).toBe(false)
    judgmentStore.record({
      key: 'x-post:status-1', contentSig: 'status-1', affects: false, affectedSymbols: [], gaps: [], judgedAt: NOW()
    })
    expect(hasPendingBloggerLead(available, judgmentStore)).toBe(false)
    expect(hasPendingBloggerLead(feed({
      items: [item, { ...item, id: 'status-2' }]
    }), judgmentStore)).toBe(true)
  })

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
    const lead = handoffStore.queryLeadsFiltered({}, () => true).items[0]!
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
    expect(handoffStore.queryLeadsFiltered({}, () => true).items).toHaveLength(0)
    expect(judgmentStore.get('x-post:status-1')?.affects).toBe(false)
    expect(judgmentStore.get('x-post:status-2')).toBeUndefined()
    expect(ask).toHaveBeenCalledTimes(1)

    const second = await judgeBloggerPostLeads({ feed: mixed, ask, store: judgmentStore, upsertHandoff, now: NOW })
    expect(second).toEqual({ judged: 0, leads: 0, skipped: 1 })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})


describe('monkeyLeadWiring: 热点 lead 已删除（用户 2026-12-25：辰龙只收舆情新闻 lead）', () => {
  it('不再导出 judgeHotTopicLeads / buildHotTopicLeadWrite；只保留博主帖内部判定', async () => {
    const wiring = await import('./monkeyLeadWiring')
    expect('judgeHotTopicLeads' in wiring).toBe(false)
    expect('buildHotTopicLeadWrite' in wiring).toBe(false)
    expect(typeof wiring.judgeBloggerPostLeads).toBe('function')
    expect(typeof wiring.buildBloggerPostLeadWrite).toBe('function')
  })
})
