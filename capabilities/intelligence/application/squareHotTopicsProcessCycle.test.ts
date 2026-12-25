import { describe, expect, it, vi } from 'vitest'

import type { BloggerFeedView, BloggerPostView } from '../contracts/bloggerPosts'
import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { judgeBloggerPostLeads, type MonkeyLeadAskPort } from '../analysis/monkeyLeadWiring'
import { runSquareHotTopicsDailySummary, runSquareHotTopicsPatrol } from '../square-hot-topics/squareHotTopicsPatrolRun'
import { processSquareHotTopicsBatch, type SquareHotTopicsAskPort } from '../square-hot-topics/squareHotTopicsProcessing'
import { createSquareHotTopicsStore } from '../square-hot-topics/squareHotTopicsStore'
import type { HotTopicsAgentTaskRunner } from './hotTopicsAgentTask'
import { runSquareHotTopicsProcessCycle, type SquareHotTopicsProcessLead } from './squareHotTopicsProcessCycle'
import { runSquareHotTopicsClassificationWithNotice } from './squareHotTopicsRuntime'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'
const T1 = '2026-12-10T01:30:00.000Z'
const T2 = '2026-12-10T02:00:00.000Z'
const NOW = () => '2026-12-10T02:30:00.000Z'

function capture(at: string, tags: readonly string[]): SquareHotTopicsCapture {
  return {
    capturedAt: at,
    sourcePage: 'https://www.binance.com/zh-CN/square/trends',
    items: tags.map((tag, index) => ({
      rank: index + 1, topicTag: tag, topicUrl: `${BASE}${tag.replace('#', '')}`, discussingCount: 100 + index
    }))
  }
}

/** 两次相同抓取 → 稳定榜（seenCount=2、无新进/掉榜）；再按测试需要分类。 */
function stableStore(tags: readonly string[]) {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(capture(T1, tags))
  store.replaceCapture(capture(T2, tags))
  return store
}

function fakeAsk(options: Readonly<{
  marketInfoByTag?: Record<string, string>
  importanceByTag?: Record<string, number>
}> = {}) {
  const calls: Array<{ kind: 'info' | 'detail' | 'patrol' | 'summary'; tag?: string }> = []
  const ask: SquareHotTopicsAskPort = async (messages) => {
    const system = messages.find(message => message.role === 'system')!.content
    const user = messages.find(message => message.role === 'user')!.content
    const tag = /话题：(\S+)/.exec(user)?.[1]
    if (system.includes('有没有市场信息')) {
      const found = tag ?? ''
      calls.push({ kind: 'info', tag: found })
      return { ok: true, text: options.marketInfoByTag?.[found] ?? '有' }
    }
    if (system.includes('classification')) {
      const found = tag ?? ''
      calls.push({ kind: 'detail', tag: found })
      return {
        ok: true,
        text: JSON.stringify({
          classification: {
            coinOrSector: 'BTC', eventKind: 'policy',
            importance: options.importanceByTag?.[found] ?? 4,
            why: '因为重要', audience: '交易员', marketImpact: true
          },
          interpretation: { what: '在争A', whyHot: '热B', whenCold: '凉C' }
        })
      }
    }
    if (system.includes('巡榜')) {
      calls.push({ kind: 'patrol' })
      const tags = [...user.matchAll(/^## (\S+)/gm)].map(match => match[1]!)
      return { ok: true, text: tags.map(item => `## ${item}\n发帖理由：理由-${item}`).join('\n') }
    }
    if (system.includes('综述')) {
      calls.push({ kind: 'summary' })
      return { ok: true, text: '今日综述' }
    }
    return { ok: true, text: '' }
  }
  return { ask, calls }
}

function runners() {
  const tasks: string[] = []
  const run: HotTopicsAgentTaskRunner['run'] = async (label, work) => {
    tasks.push(label)
    return work()
  }
  return { tasks, runHotTask: run, runDigestTask: run }
}

function notifier() {
  const decisions: Array<readonly { slug: string; marketInfo?: boolean }[]> = []
  const marketInfoNotifier = vi.fn(async (entries: readonly { slug: string; marketInfo?: boolean }[]) => {
    decisions.push(entries)
  })
  return { marketInfoNotifier, decisions }
}

function feed(items: readonly BloggerPostView[]): BloggerFeedView {
  return {
    state: 'available', asOf: T2, generatedAt: T2, items
  } as BloggerFeedView
}

const postItem = (id: string) => ({
  id, handle: 'Cobie', postedAt: T1, url: `https://x.com/Cobie/status/${id}`,
  text: `观点帖 ${id}，影响 BTC 短线`, textState: 'available' as const
})

describe('#4 runtime 每轮编排（行为级，不读源码字符串）', () => {
  it('无 classify/patrol/summary/lead 活：不建任何任务、不调 askAgent，但证明/推送仍执行一次、no-change 轮次照写', async () => {
    const store = stableStore(['#A'])
    store.applyTopicClassification({ slug: 'A', classification: { importance: 2, marketInfo: true }, interpretedState: 'none' })
    const { ask, calls } = fakeAsk()
    const { tasks, runHotTask, runDigestTask } = runners()
    const { marketInfoNotifier } = notifier()
    const notify = vi.fn(async () => {})
    const leadStore = createMonkeyLeadJudgmentStore(':memory:')
    leadStore.record({ key: 'x-post:p1', contentSig: 'p1', affects: false, affectedSymbols: [], gaps: [], judgedAt: T1 })
    const lead: SquareHotTopicsProcessLead = {
      readFeed: async () => feed([postItem('p1')]),
      judge: vi.fn(async () => undefined),
      store: leadStore
    }
    const result = await runSquareHotTopicsProcessCycle({
      store, askAgent: ask, runHotTask, runDigestTask, now: NOW, timeZone: 'UTC',
      marketInfoNotifier, notifyNewTopicsAfterMarketInfo: notify, lead
    })
    expect(tasks).toEqual([])
    expect(calls).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(marketInfoNotifier).not.toHaveBeenCalled()
    expect(lead.judge).not.toHaveBeenCalled()
    expect(store.listPatrolRounds()).toHaveLength(1)
    expect(store.listPatrolRounds()[0]).toMatchObject({ agentCalled: false })
    expect(result.processed).toMatchObject({ pending: 0, classified: 0, interpreted: 0 })
  })

  it('有 pending：恰好一个 classify 任务，按 #88 逐话题 market-info → 回调写 market_info/证明推送 → detail；不多/少调用', async () => {
    const store = stableStore(['#A', '#B'])
    const { ask, calls } = fakeAsk({ importanceByTag: { '#A': 2, '#B': 2 } })
    const events: string[] = []
    const wrapped: SquareHotTopicsAskPort = async (messages) => {
      const system = messages.find(message => message.role === 'system')!.content
      const user = messages.find(message => message.role === 'user')!.content
      const tag = /话题：(\S+)/.exec(user)?.[1] ?? ''
      events.push(system.includes('有没有市场信息') ? `info:${tag}` : `detail:${tag}`)
      return ask(messages)
    }
    const { tasks, runHotTask, runDigestTask } = runners()
    const { marketInfoNotifier, decisions } = notifier()
    const notify = vi.fn(async () => { events.push('proof-push') })
    const wrappedNotifier = vi.fn(async (entries: readonly { slug: string; marketInfo?: boolean }[]) => {
      events.push('write-market-info')
      await marketInfoNotifier(entries)
    })
    await runSquareHotTopicsProcessCycle({
      store, askAgent: wrapped, runHotTask, runDigestTask, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: wrappedNotifier, notifyNewTopicsAfterMarketInfo: notify
    })
    expect(tasks).toEqual(['classify'])
    expect(calls).toEqual([
      { kind: 'info', tag: '#A' }, { kind: 'info', tag: '#B' },
      { kind: 'detail', tag: '#A' }, { kind: 'detail', tag: '#B' }
    ])
    expect(events).toEqual([
      'info:#A', 'info:#B', 'write-market-info', 'proof-push', 'detail:#A', 'detail:#B'
    ])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(decisions).toEqual([[{ slug: 'A', marketInfo: true }, { slug: 'B', marketInfo: true }]])
    expect(store.listTopicStates().map(state => state.slug).sort()).toEqual(['A', 'B'])
    for (const state of store.listTopicStates()) {
      expect(state).toMatchObject({ classifyState: 'classified', importance: 2, interpretedState: 'none' })
      expect(state.interpretation).toBeUndefined()
    }
  })

  it('patrol：无变化且无 worthy 时不进任务、不调 askAgent 但写 agentCalled:false 轮次；有待 worthy 时进任务且 write', async () => {
    const idleStore = stableStore(['#A'])
    idleStore.applyTopicClassification({ slug: 'A', classification: { importance: 2, marketInfo: true }, interpretedState: 'none' })
    const idleAsk = fakeAsk()
    const idleRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store: idleStore, askAgent: idleAsk.ask, ...idleRunners, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}
    })
    expect(idleRunners.tasks).not.toContain('patrol')
    expect(idleAsk.calls.filter(call => call.kind === 'patrol')).toHaveLength(0)
    expect(idleStore.listPatrolRounds()[0]).toMatchObject({ agentCalled: false })

    const worthyStore = createSquareHotTopicsStore(':memory:')
    worthyStore.replaceCapture(capture(T1, ['#A']))
    const risingSecond = capture(T2, ['#A'])
    worthyStore.replaceCapture({ ...risingSecond, items: [{ ...risingSecond.items[0]!, discussingCount: 200 }] })
    worthyStore.applyTopicClassification({ slug: 'A', classification: { importance: 4, marketInfo: true, marketImpact: true }, interpretedState: 'pending' })
    worthyStore.applyTopicInterpretation({ slug: 'A', interpretation: '#A · 原始解读', interpretedAt: T1 })
    const worthyAsk = fakeAsk()
    const worthyRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store: worthyStore, askAgent: worthyAsk.ask, ...worthyRunners, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}
    })
    expect(worthyRunners.tasks).toContain('patrol')
    expect(worthyAsk.calls.filter(call => call.kind === 'patrol')).toHaveLength(1)
    const round = worthyStore.listPatrolRounds()[0]!
    expect(round.agentCalled).toBe(true)
    const worthy = worthyStore.listTopicStates().find(state => state.slug === 'A')!
    expect(worthy.postWorthy).toBe(true)
    expect(worthy.postReason).toBe('理由-#A')
    expect(worthy.interpretation).toBe('#A · 原始解读')
  })

  it('summary：到点未写才进任务写综述；已写或非时段不建任务/不调模型', async () => {
    const make = () => {
      const store = stableStore(['#A'])
      store.applyTopicClassification({ slug: 'A', classification: { importance: 2, marketInfo: true }, interpretedState: 'none' })
      return store
    }
    const dueStore = make()
    const dueAsk = fakeAsk()
    const dueRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store: dueStore, askAgent: dueAsk.ask, ...dueRunners, now: () => '2026-12-10T08:05:00.000Z', timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}
    })
    expect(dueRunners.tasks).toEqual(['summary'])
    expect(dueAsk.calls.filter(call => call.kind === 'summary')).toHaveLength(1)
    expect(dueStore.listDailySummaries()).toHaveLength(1)
    expect(dueStore.listDailySummaries()[0]).toMatchObject({ slotKey: '2026-12-10T08:00', summary: '今日综述' })

    const writtenStore = make()
    writtenStore.writeDailySummary({ slotKey: '2026-12-10T08:00', summary: '原文', at: '2026-12-10T08:01:00.000Z' })
    const writtenAsk = fakeAsk()
    const writtenRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store: writtenStore, askAgent: writtenAsk.ask, ...writtenRunners, now: () => '2026-12-10T08:05:00.000Z', timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}
    })
    expect(writtenRunners.tasks).toEqual([])
    expect(writtenAsk.calls).toEqual([])
    expect(writtenStore.listDailySummaries()[0]?.summary).toBe('原文')

    const offSlotStore = make()
    const offSlotAsk = fakeAsk()
    const offSlotRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store: offSlotStore, askAgent: offSlotAsk.ask, ...offSlotRunners, now: () => '2026-12-10T08:35:00.000Z', timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}
    })
    expect(offSlotRunners.tasks).toEqual([])
    expect(offSlotAsk.calls).toEqual([])
    expect(offSlotStore.listDailySummaries()).toEqual([])
  })

  it('lead：无待判不进任务；有未判帖时一个 lead 任务批量判完全部帖子，已判跳过', async () => {
    const store = stableStore(['#A'])
    store.applyTopicClassification({ slug: 'A', classification: { importance: 2, marketInfo: true }, interpretedState: 'none' })
    const handoffStore = createMonkeyHandoffStore(':memory:')
    const leadStore = createMonkeyLeadJudgmentStore(':memory:')
    const upsertHandoff = vi.fn(async (input: Parameters<typeof handoffStore.upsert>[0]) => handoffStore.upsert(input))
    const leadAsk = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=否 | 只是观点\ninstruments=' }))
    const leadFeed = feed([postItem('p1'), { ...postItem('p2'), handle: 'EmberCN', url: 'https://x.com/EmberCN/status/p2' }])
    const judge = vi.fn(async (input: BloggerFeedView) => judgeBloggerPostLeads({
      feed: input, ask: leadAsk, store: leadStore, upsertHandoff, now: NOW
    }))
    const lead: SquareHotTopicsProcessLead = { readFeed: async () => leadFeed, judge, store: leadStore }
    const firstAsk = fakeAsk()
    const firstRunners = runners()
    await runSquareHotTopicsProcessCycle({
      store, askAgent: firstAsk.ask, ...firstRunners, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {}, lead
    })
    expect(firstRunners.tasks).toEqual(['lead'])
    expect(judge).toHaveBeenCalledTimes(1)
    expect(leadAsk).toHaveBeenCalledTimes(2)
    expect(leadStore.get('x-post:p1')).toBeDefined()
    expect(leadStore.get('x-post:p2')).toBeDefined()

    // 都已判过：不进 lead 任务、不再问；状态/判定不变。
    const secondAsk = fakeAsk()
    const secondRunners = runners()
    const secondJudge = vi.fn(async () => undefined)
    await runSquareHotTopicsProcessCycle({
      store, askAgent: secondAsk.ask, ...secondRunners, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: notifier().marketInfoNotifier, notifyNewTopicsAfterMarketInfo: async () => {},
      lead: { ...lead, judge: secondJudge }
    })
    expect(secondRunners.tasks).toEqual([])
    expect(secondJudge).not.toHaveBeenCalled()
    expect(leadAsk).toHaveBeenCalledTimes(2)
  })

  it('等价性：同一输入下降频前无条件调用与降频后前置判空，话题状态/分类字段/worthy/postReason/lead 判定逐项相同', async () => {
    const scenario = () => {
      const store = stableStore(['#A', '#B'])
      const handoffStore = createMonkeyHandoffStore(':memory:')
      const leadStore = createMonkeyLeadJudgmentStore(':memory:')
      const upsertHandoff = vi.fn(async (input: Parameters<typeof handoffStore.upsert>[0]) => handoffStore.upsert(input))
      const leadAsk = vi.fn<MonkeyLeadAskPort>(async () => ({ ok: true, text: 'affects=否 | 只是观点\ninstruments=' }))
      const leadFeed = feed([postItem('p1'), { ...postItem('p2'), handle: 'EmberCN', url: 'https://x.com/EmberCN/status/p2' }])
      const fake = fakeAsk({ importanceByTag: { '#A': 4, '#B': 2 } })
      const r = runners()
      const { marketInfoNotifier } = notifier()
      const notify = vi.fn(async () => {})
      const lead: SquareHotTopicsProcessLead = {
        readFeed: async () => leadFeed,
        judge: async (input) => judgeBloggerPostLeads({ feed: input, ask: leadAsk, store: leadStore, upsertHandoff, now: NOW }),
        store: leadStore
      }
      return { store, ask: fake.ask, fake, r, marketInfoNotifier, notify, lead, leadStore, leadAsk }
    }
    const now = () => '2026-12-10T08:05:00.000Z'
    const production = scenario()
    await runSquareHotTopicsProcessCycle({
      store: production.store, askAgent: production.ask, ...production.r, now, timeZone: 'UTC',
      marketInfoNotifier: production.marketInfoNotifier, notifyNewTopicsAfterMarketInfo: production.notify,
      lead: production.lead
    })
    const legacy = scenario()
    // 降频前行为：无条件进入四个任务（同样 #88 回调/证明推送顺序）。
    let proofAndPushDone = false
    const onDecided = async (decisions: readonly { slug: string; marketInfo?: boolean }[]) => {
      await legacy.marketInfoNotifier(decisions)
      await legacy.notify()
      proofAndPushDone = true
    }
    const notifyAfter = async () => { if (proofAndPushDone) return; await legacy.notify(); proofAndPushDone = true }
    await runSquareHotTopicsClassificationWithNotice(
      () => legacy.r.runHotTask('classify', () => processSquareHotTopicsBatch({
        store: legacy.store, askAgent: legacy.ask, now, proofOf: (slug) => legacy.store.proofs.getProof(slug), onMarketInfoDecided: onDecided
      })), notifyAfter
    )
    await legacy.r.runHotTask('patrol', () => runSquareHotTopicsPatrol({ store: legacy.store, askAgent: legacy.ask, now }))
    await legacy.r.runHotTask('summary', () => runSquareHotTopicsDailySummary({ store: legacy.store, askAgent: legacy.ask, now, timeZone: 'UTC' }))
    await legacy.r.runDigestTask('lead', async () => { const f = await legacy.lead.readFeed(); await legacy.lead.judge(f) })

    expect(production.r.tasks).toEqual(legacy.r.tasks)
    expect(production.r.tasks).toEqual(['classify', 'patrol', 'summary', 'lead'])
    expect(production.fake.calls).toEqual(legacy.fake.calls)
    expect(production.notify).toHaveBeenCalledTimes(1)
    expect(legacy.notify).toHaveBeenCalledTimes(1)
    expect(production.store.listTopicStates()).toEqual(legacy.store.listTopicStates())
    expect(production.store.listPatrolRounds()).toEqual(legacy.store.listPatrolRounds())
    expect(production.store.listDailySummaries()).toEqual(legacy.store.listDailySummaries())
    expect(production.leadStore.get('x-post:p1')).toEqual(legacy.leadStore.get('x-post:p1'))
    expect(production.leadStore.get('x-post:p2')).toEqual(legacy.leadStore.get('x-post:p2'))
    expect(production.leadAsk).toHaveBeenCalledTimes(legacy.leadAsk.mock.calls.length)
  })

  it('等价性（空轮）：降频前建 4 个任务外壳 vs 降频后 0 个，但证明推送/巡榜记录/话题与 lead 状态逐项相同', async () => {
    const make = () => {
      const store = stableStore(['#A'])
      store.applyTopicClassification({ slug: 'A', classification: { importance: 2, marketInfo: true }, interpretedState: 'none' })
      const leadStore = createMonkeyLeadJudgmentStore(':memory:')
      leadStore.record({ key: 'x-post:p1', contentSig: 'p1', affects: false, affectedSymbols: [], gaps: [], judgedAt: T1 })
      const fake = fakeAsk()
      const r = runners()
      const { marketInfoNotifier } = notifier()
      const notify = vi.fn(async () => {})
      const lead: SquareHotTopicsProcessLead = {
        readFeed: async () => feed([postItem('p1')]),
        judge: vi.fn(async () => undefined),
        store: leadStore
      }
      return { store, ask: fake.ask, fake, r, marketInfoNotifier, notify, lead, leadStore }
    }
    const production = make()
    await runSquareHotTopicsProcessCycle({
      store: production.store, askAgent: production.ask, ...production.r, now: NOW, timeZone: 'UTC',
      marketInfoNotifier: production.marketInfoNotifier, notifyNewTopicsAfterMarketInfo: production.notify,
      lead: production.lead
    })
    const legacy = make()
    let done = false
    const notifyAfter = async () => { if (done) return; await legacy.notify(); done = true }
    await runSquareHotTopicsClassificationWithNotice(
      () => legacy.r.runHotTask('classify', () => processSquareHotTopicsBatch({
        store: legacy.store, askAgent: legacy.ask, now: NOW, proofOf: (slug) => legacy.store.proofs.getProof(slug),
        onMarketInfoDecided: async (decisions) => {
          await legacy.marketInfoNotifier(decisions); await legacy.notify(); done = true
        }
      })), notifyAfter
    )
    await legacy.r.runHotTask('patrol', () => runSquareHotTopicsPatrol({ store: legacy.store, askAgent: legacy.ask, now: NOW }))
    await legacy.r.runHotTask('summary', () => runSquareHotTopicsDailySummary({ store: legacy.store, askAgent: legacy.ask, now: NOW, timeZone: 'UTC' }))
    await legacy.r.runDigestTask('lead', async () => { const f = await legacy.lead.readFeed(); await legacy.lead.judge(f) })

    expect(production.r.tasks).toEqual([])
    expect(legacy.r.tasks).toEqual(['classify', 'patrol', 'summary', 'lead'])
    expect(production.fake.calls).toEqual([])
    expect(legacy.fake.calls).toEqual([])
    expect(production.notify).toHaveBeenCalledTimes(1)
    expect(legacy.notify).toHaveBeenCalledTimes(1)
    expect(production.store.listTopicStates()).toEqual(legacy.store.listTopicStates())
    expect(production.store.listPatrolRounds()).toEqual(legacy.store.listPatrolRounds())
    expect(production.store.listDailySummaries()).toEqual(legacy.store.listDailySummaries())
    expect(production.leadStore.get('x-post:p1')).toEqual(legacy.leadStore.get('x-post:p1'))
  })
})
