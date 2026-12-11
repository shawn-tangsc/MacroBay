import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import {
  HOT_TOPIC_CLASSIFY_QUESTIONS,
  HOT_TOPIC_INTERPRET_QUESTIONS,
  buildClassifyQuestionMessages,
  buildInterpretQuestionMessages
} from './squareHotTopicsPrompts'
import { processSquareHotTopicsBatch, type SquareHotTopicsAskPort } from './squareHotTopicsProcessing'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'
const CAPTURE: SquareHotTopicsCapture = {
  capturedAt: '2026-12-09T02:00:00.000Z',
  sourcePage: 'https://www.binance.com/zh-CN/square/trends',
  items: [
    { rank: 1, topicTag: '#话题一', topicUrl: `${BASE}a`, discussingCount: 100 },
    { rank: 2, topicTag: '#话题二', topicUrl: `${BASE}b`, discussingCount: 50 },
    { rank: 3, topicTag: '#话题三', topicUrl: `${BASE}c`, discussingCount: 10 }
  ]
}

function storeWithCapture() {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(CAPTURE)
  return store
}

function topicOf(user: string): string {
  return /话题：(\S+)/.exec(user)?.[1] ?? ''
}

function makeAsk(overrides?: {
  importanceByTag?: Record<string, string>
  marketImpactByTag?: Record<string, string>
  eventKindByTag?: Record<string, string>
  failFor?: (system: string, tag: string) => boolean
  emptyFor?: (system: string, tag: string) => boolean
}): { ask: SquareHotTopicsAskPort; calls: string[] } {
  const calls: string[] = []
  const ask: SquareHotTopicsAskPort = async (messages) => {
    const system = messages.find((message) => message.role === 'system')!.content
    const user = messages.find((message) => message.role === 'user')!.content
    const tag = topicOf(user)
    calls.push(`${tag}:${system.slice(0, 12)}`)
    if (overrides?.failFor?.(system, tag)) return { ok: false, code: 'model-not-ready' }
    if (overrides?.emptyFor?.(system, tag)) return { ok: true, text: '' }
    if (system.includes('主要涉及')) return { ok: true, text: 'BTC' }
    if (system.includes('属于哪一类事件')) return { ok: true, text: overrides?.eventKindByTag?.[tag] ?? 'policy' }
    if (system.includes('重要性 1–5')) return { ok: true, text: overrides?.importanceByTag?.[tag] ?? '3' }
    if (system.includes('为什么值得看')) return { ok: true, text: '这条值得看' }
    if (system.includes('谁会最关心')) return { ok: true, text: '交易员' }
    if (system.includes('是否直接影响')) return { ok: true, text: overrides?.marketImpactByTag?.[tag] ?? '是' }
    if (system.includes('在争什么')) return { ok: true, text: '大家在争这件事' }
    if (system.includes('凭什么这么热')) return { ok: true, text: '排名靠前、讨论数多' }
    if (system.includes('什么情况它就凉了')) return { ok: true, text: '讨论数跌破一半' }
    return { ok: true, text: '' }
  }
  return { ask, calls }
}

const NOW = () => '2026-12-09T02:01:00.000Z'

describe('热点线：纯文本多问、代码拼装', () => {
  it('分类 6 问/条；重要性 ≥3 的再问 3 段；没有 JSON', async () => {
    const store = storeWithCapture()
    const { ask, calls } = makeAsk({ importanceByTag: { '#话题一': '3', '#话题二': '4', '#话题三': '5' } })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })

    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 3 })
    // 3 条 × 5 问分类 + 2 条 × 3 问解读 = 21 次；每条分类正好 5 次。
    expect(calls).toHaveLength(27)
    for (const tag of ['#话题一', '#话题二', '#话题三']) {
      expect(calls.filter((call) => call.startsWith(`${tag}:`)).length).toBe(9)
    }
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ classifyState: 'classified', importance: 3, interpretedState: 'done' })
    expect(states.get('b')).toMatchObject({ classifyState: 'classified', importance: 4, interpretedState: 'done' })
    expect(states.get('c')).toMatchObject({ classifyState: 'classified', importance: 5, interpretedState: 'done' })
    expect(states.get('b')?.interpretation?.startsWith('#话题二 · ')).toBe(true)
    expect(states.get('b')?.interpretation).toContain('大家在争这件事')

    // 题面不含 JSON / {" / 字段结构（用户 2026-12-09）。
    const topics = store.listTopicStates()
    const topic = topics[0]!
    const classification = { slug: topic.slug, eventKind: 'policy' as const, importance: 4 as const, missing: [] as const }
    const all = [
      ...HOT_TOPIC_CLASSIFY_QUESTIONS.flatMap((question) => buildClassifyQuestionMessages(question, topic)),
      ...HOT_TOPIC_INTERPRET_QUESTIONS.flatMap((question) => buildInterpretQuestionMessages({ question, topic, classification, peers: topics.slice(1) }))
    ].map((message) => message.content.toLowerCase()).join('\n')
    expect(all).not.toContain('json')
    expect(all).not.toContain('{"')
    expect(all).not.toContain('字段结构')
  })

  it('某问拿不到 → 该字段缺席、记 classify-missing、其余照落', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '3', '#话题二': '4', '#话题三': '5' },
      failFor: (system, tag) => tag === '#话题二' && system.includes('为什么值得看')
    })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0, partial: 1 })
    const b = store.listTopicStates().find((state) => state.slug === 'b')!
    expect(b).toMatchObject({ classifyState: 'classified', importance: 4 })
    expect(b.reasonCode).toBe('classify-missing:why')
    expect(b.classificationJson ?? '').not.toContain('why')
  })

  it('全 5 问都没拿到 → 该条 classify-failed:no-output，其它条照常', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题三': '5' },
      failFor: (_system, tag) => tag === '#话题三'
    })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ pending: 3, classified: 2, failed: 1 })
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('c')).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-failed:no-output' })
    expect(states.get('a')?.classifyState).toBe('classified')
  })

  it('解读三问全空 → hot-topic-no-output；有任一段就照发', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '4', '#话题二': '5', '#话题三': '3' },
      emptyFor: (system, tag) => tag === '#话题一' && (
        system.includes('在争什么') || system.includes('凭什么这么热') || system.includes('什么情况它就凉了')
      )
    })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ classified: 3, interpreted: 2 })
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ interpretedState: 'failed', reasonCode: 'hot-topic-no-output' })
    expect(states.get('b')).toMatchObject({ interpretedState: 'done' })
    expect(states.get('c')).toMatchObject({ interpretedState: 'done' })
  })

  it('资金流归 etf-flow/capital-flow，价格涨跌才是 market-move', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture({
      capturedAt: '2026-12-09T02:00:00.000Z',
      sourcePage: 'https://www.binance.com/zh-CN/square/trends',
      items: [
        { rank: 1, topicTag: '#比特币现货ETF单日净流入4.18亿美元创月余新高', topicUrl: `${BASE}etf`, discussingCount: 81 },
        { rank: 2, topicTag: '#BTC跌破47000', topicUrl: `${BASE}btc`, discussingCount: 40 },
        { rank: 3, topicTag: '#某稳定币当日增发2亿', topicUrl: `${BASE}stable`, discussingCount: 20 }
      ]
    })
    const { ask } = makeAsk({
      eventKindByTag: {
        '#比特币现货ETF单日净流入4.18亿美元创月余新高': 'etf-flow',
        '#BTC跌破47000': 'market-move',
        '#某稳定币当日增发2亿': 'capital-flow'
      }
    })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    expect(summary.classified).toBe(3)
    const byTag = new Map(store.listTopicStates().map((state) => [state.topicTag, state]))
    expect(byTag.get('#比特币现货ETF单日净流入4.18亿美元创月余新高')?.eventKind).toBe('etf-flow')
    expect(byTag.get('#BTC跌破47000')?.eventKind).toBe('market-move')
    expect(byTag.get('#某稳定币当日增发2亿')?.eventKind).toBe('capital-flow')
  })

  it('与加密无关但极重：重要性 4、市场影响否，仍进解读（两个维度独立）', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '4' },
      marketImpactByTag: { '#话题一': '否' }
    })
    await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a).toMatchObject({ importance: 4, interpretedState: 'done' })
    expect(JSON.parse(a.classificationJson ?? '{}').marketImpact).toBe(false)
  })

  it('小币种暴涨：重要性 2、市场影响是，但不进解读', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '2' },
      marketImpactByTag: { '#话题一': '是' }
    })
    await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a).toMatchObject({ importance: 2, interpretedState: 'none' })
    expect(JSON.parse(a.classificationJson ?? '{}').marketImpact).toBe(true)
  })

  it('重要性 <3 不调申猴解读；≥3 才调（阈值 3）', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题一': '2', '#话题二': '2', '#话题三': '2' } })
    const agent = vi.fn(ask)
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: agent, now: NOW })
    expect(summary.interpreted).toBe(0)
    // 只问了 3 次「为什么值得看」，没有三段解读。
    expect(agent).toHaveBeenCalledTimes(3)
  })

  it('封闭字段走本地：事件类/重要性/受众/币种；为什么值得看与三段解读走申猴', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题二': '4' } })
    const local = vi.fn(ask)
    const agent = vi.fn(ask)
    const log = vi.fn()
    await processSquareHotTopicsBatch({ store, askLocal: local, askAgent: agent, now: NOW, log })

    // 每条分类 4 问走本地（币种/事件类/重要性/受众），3 条 = 12；
    // 「为什么值得看」3 条 + 重要性 ≥4 的 #话题二 三段解读 = 6 走申猴。
    expect(local).toHaveBeenCalledTimes(15)
    expect(agent).toHaveBeenCalledTimes(12)
    const questionLogs = log.mock.calls
      .filter((call) => (call[2] as { marker?: string }).marker === 'mi.square-hot-topics.question')
      .map((call) => call[2] as { question: string; model: string })
    expect(questionLogs.find((entry) => entry.question === 'event-kind')?.model).toBe('local')
    expect(questionLogs.find((entry) => entry.question === 'importance')?.model).toBe('local')
    expect(questionLogs.find((entry) => entry.question === 'audience')?.model).toBe('local')
    expect(questionLogs.find((entry) => entry.question === 'why')?.model).toBe('agent')
    expect(questionLogs.find((entry) => entry.question === 'what')?.model).toBe('agent')
  })

  it('本地模型不可用：三个字段缺席、不整批失败；申猴该问的照常问', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk()
    const local = vi.fn(async () => ({ ok: false as const, code: 'model-unavailable' }))
    const agent = vi.fn(ask)
    const summary = await processSquareHotTopicsBatch({ store, askLocal: local, askAgent: agent, now: NOW })

    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0 })
    // 巡榜要靠这个信号把「没判」和「没变化」分开，所以它必须从这一层带出去。
    expect(summary.localFailure).toBe('model-unavailable')
    expect(summary.partial).toBe(3)
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a.eventKind).toBeUndefined()
    expect(a.importance).toBeUndefined()
    expect(a.reasonCode).toBe('classify-missing:coin,event-kind,importance,audience,market-impact')
    // 重要度假席 → 按既有闸不进入三段解读；申猴的「为什么值得看」照常问。
    expect(a.interpretedState).toBe('none')
    expect(agent).toHaveBeenCalledTimes(3)
  })

  it('零待判也打一行分类日志；正常轮次打 pending/classified/failed/partial/interpreted', async () => {
    const empty = createSquareHotTopicsStore(':memory:')
    const log = vi.fn()
    await processSquareHotTopicsBatch({ store: empty, askLocal: vi.fn(), askAgent: vi.fn(), now: NOW, log })
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
    }))

    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题二': '4' } })
    await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW, log })
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 3
    }))
  })
})
