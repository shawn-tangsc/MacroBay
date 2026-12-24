import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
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
  marketInfoByTag?: Record<string, string>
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
    if (system.includes('有没有市场信息')) return { ok: true, text: overrides?.marketInfoByTag?.[tag] ?? '有' }
    if (system.includes('在争什么')) return { ok: true, text: '大家在争这件事' }
    if (system.includes('凭什么这么热')) return { ok: true, text: '排名靠前、讨论数多' }
    if (system.includes('什么情况它就凉了')) return { ok: true, text: '讨论数跌破一半' }
    return { ok: true, text: '' }
  }
  return { ask, calls }
}

const NOW = () => '2026-12-09T02:01:00.000Z'

describe('热点线：纯文本多问、代码拼装', () => {
  it('分类 7 问/条；重要性 ≥3 的再问 3 段；没有 JSON', async () => {
    const store = storeWithCapture()
    const { ask, calls } = makeAsk({ importanceByTag: { '#话题一': '3', '#话题二': '4', '#话题三': '5' } })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })

    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 3 })
    // 3 条 × 7 问分类 + 3 条 × 3 问解读 = 30 次；每条分类正好 7 次、解读 3 次。
    expect(calls).toHaveLength(30)
    for (const tag of ['#话题一', '#话题二', '#话题三']) {
      expect(calls.filter((call) => call.startsWith(`${tag}:`)).length).toBe(10)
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

  it('market-info 失败 → 该条留 pending 记 classify-missing:market-info，其它条照常', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题三': '5' },
      failFor: (_system, tag) => tag === '#话题三'
    })
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ pending: 3, classified: 2, failed: 1 })
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('c')).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-missing:market-info' })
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

  it('重要性 <3 不调三段解读；≥3 才调（阈值 3）', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题一': '2', '#话题二': '2', '#话题三': '2' } })
    const agent = vi.fn(ask)
    const summary = await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: agent, now: NOW })
    expect(summary.interpreted).toBe(0)
    // 3 条 × 7 问分类（封闭字段也走青尾），没有三段解读。
    expect(agent).toHaveBeenCalledTimes(21)
  })

  it('封闭字段也走青尾：币种/事件类/重要性/受众/为什么值得看/市场影响全部由青尾回答', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题二': '4' } })
    const local = vi.fn(ask)
    const agent = vi.fn(ask)
    const log = vi.fn()
    await processSquareHotTopicsBatch({ store, askLocal: local, askAgent: agent, now: NOW, log })

    // 3 条 × 7 问分类 = 21（全部走青尾）；3 条重要性都 ≥3，各再问 3 段解读 → 共 30。
    // 本地模型只做标题翻译，分类不再调它。
    expect(local).not.toHaveBeenCalled()
    expect(agent).toHaveBeenCalledTimes(30)
    const questionLogs = log.mock.calls
      .filter((call) => (call[2] as { marker?: string }).marker === 'mi.square-hot-topics.question')
      .map((call) => call[2] as { question: string; model: string })
    expect(questionLogs.find((entry) => entry.question === 'event-kind')?.model).toBe('agent')
    expect(questionLogs.find((entry) => entry.question === 'importance')?.model).toBe('agent')
    expect(questionLogs.find((entry) => entry.question === 'audience')?.model).toBe('agent')
    expect(questionLogs.find((entry) => entry.question === 'why')?.model).toBe('agent')
    expect(questionLogs.find((entry) => entry.question === 'what')?.model).toBe('agent')
  })

  it('青尾有一问失败：那个字段缺席、不整批失败，其它问照常问', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ failFor: (system) => system.includes('重要性 1–5') })
    const local = vi.fn(ask)
    const agent = vi.fn(ask)
    const summary = await processSquareHotTopicsBatch({ store, askLocal: local, askAgent: agent, now: NOW })

    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0 })
    expect(summary.partial).toBe(3)
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a.eventKind).toBe('policy')
    expect(a.importance).toBeUndefined()
    expect(a.reasonCode).toBe('classify-missing:importance')
    // 重要性缺席 → 按既有闸不进入三段解读；其它五问照常问完。
    expect(a.interpretedState).toBe('none')
    expect(agent).toHaveBeenCalledTimes(21)
  })

  it('无市场信息（新人宝典式教程）→ marketInfo=false 写进分类，不解读（即使重要性 4）', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '4' },
      marketInfoByTag: { '#话题一': '无' }
    })
    await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    // 判「无」即止：其余分类问（含重要性）不再问，字段缺席。
    expect(a.importance).toBeUndefined()
    expect(a.interpretedState).toBe('none')
    expect(a.interpretation).toBeUndefined()
    expect(JSON.parse(a.classificationJson ?? '{}').marketInfo).toBe(false)
    // 其它两条有市场信息，照常解读。
    expect(store.listTopicStates().filter((state) => state.interpretedState === 'done')).toHaveLength(2)
  })

  it('真实市场事件（401k / 英伟达 / 量子攻击 / 美联储）答「有」→ marketInfo=true，照常解读', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      importanceByTag: { '#话题一': '4', '#话题二': '4', '#话题三': '4' },
      marketInfoByTag: { '#话题一': '有', '#话题二': '有', '#话题三': '有' }
    })
    await processSquareHotTopicsBatch({ store, askLocal: ask, askAgent: ask, now: NOW })
    for (const state of store.listTopicStates()) {
      expect(JSON.parse(state.classificationJson ?? '{}').marketInfo).toBe(true)
      expect(state.interpretedState).toBe('done')
    }
  })

  it('market-info 未判 → 留 pending，下一轮只补问这一问后再定', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk()
    let infoCalls = 0
    const wrapped: SquareHotTopicsAskPort = async (messages) => {
      const system = messages.find((message) => message.role === 'system')!.content
      const user = messages.find((message) => message.role === 'user')!.content
      if (system.includes('有没有市场信息') && user.includes('#话题一')) {
        infoCalls += 1
        if (infoCalls === 1) return { ok: false, code: 'model-unavailable' }
        return { ok: true, text: '有' }
      }
      return ask(messages)
    }
    const first = await processSquareHotTopicsBatch({ store, askLocal: wrapped, askAgent: wrapped, now: NOW })
    expect(first).toMatchObject({ pending: 3, classified: 2, failed: 1 })
    const a1 = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a1.classifyState).toBe('pending')
    expect(a1.classificationJson).toBeUndefined()

    const second = await processSquareHotTopicsBatch({ store, askLocal: wrapped, askAgent: wrapped, now: NOW })
    expect(second).toMatchObject({ pending: 1, classified: 1, failed: 0 })
    const a2 = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a2.classifyState).toBe('classified')
    expect(JSON.parse(a2.classificationJson ?? '{}').marketInfo).toBe(true)
  })

  it('历史已分类但缺 marketInfo → 只补问 market-info：无 → false 不解读；有 → 恢复解读', async () => {
    const legacy = {
      importance: 4,
      eventKind: 'policy',
      why: '旧分类',
      marketImpact: true
    } as const

    const storeNone = storeWithCapture()
    storeNone.applyTopicClassification({ slug: 'a', classification: legacy, interpretedState: 'none' })
    const noneAsk = makeAsk({ marketInfoByTag: { '#话题一': '无' } })
    await processSquareHotTopicsBatch({ store: storeNone, askLocal: noneAsk.ask, askAgent: noneAsk.ask, now: NOW })
    const a = storeNone.listTopicStates().find((state) => state.slug === 'a')!
    expect(JSON.parse(a.classificationJson ?? '{}').marketInfo).toBe(false)
    expect(a.interpretedState).toBe('none')
    expect(a.interpretation).toBeUndefined()
    // 补问只问了 a 的 market-info 一次；b/c 是 pending 走完整分类。
    expect(noneAsk.calls.filter((call) => call.startsWith('#话题一:'))).toHaveLength(1)

    const storeYes = storeWithCapture()
    storeYes.applyTopicClassification({ slug: 'a', classification: legacy, interpretedState: 'none' })
    const yesAsk = makeAsk()
    await processSquareHotTopicsBatch({ store: storeYes, askLocal: yesAsk.ask, askAgent: yesAsk.ask, now: NOW })
    const aYes = storeYes.listTopicStates().find((state) => state.slug === 'a')!
    expect(JSON.parse(aYes.classificationJson ?? '{}').marketInfo).toBe(true)
    expect(aYes.interpretedState).toBe('done')
    expect(aYes.interpretation).toContain('大家在争这件事')
    // 只问了 a 的 market-info + 三段解读（4 次），没有重问其余 6 个分类问。
    expect(yesAsk.calls.filter((call) => call.startsWith('#话题一:'))).toHaveLength(4)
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

  it('两阶段：先把本批所有话题的 market-info 问完并回调，再问其余分类问与解读；false 不继续', async () => {
    const store = storeWithCapture()
    const events: string[] = []
    const { ask } = makeAsk({ marketInfoByTag: { '#话题二': '无' } })
    const wrapped: SquareHotTopicsAskPort = async (messages) => {
      const system = messages.find((message) => message.role === 'system')!.content
      const user = messages.find((message) => message.role === 'user')!.content
      if (system.includes('有没有市场信息')) events.push(`info:${topicOf(user)}`)
      else if (system.includes('在争什么') || system.includes('凭什么这么热') || system.includes('什么情况它就凉了')) {
        events.push(`interpret:${topicOf(user)}`)
      } else events.push(`classify:${topicOf(user)}`)
      return ask(messages)
    }
    const onMarketInfoDecided = vi.fn(async (entries: readonly { slug: string; marketInfo: boolean | undefined }[]) => {
      events.push(`callback:${entries.map((entry) => `${entry.slug}=${String(entry.marketInfo)}`).join(',')}`)
    })
    await processSquareHotTopicsBatch({
      store, askLocal: wrapped, askAgent: wrapped, now: NOW, onMarketInfoDecided
    })
    expect(onMarketInfoDecided).toHaveBeenCalledTimes(1)
    expect(onMarketInfoDecided.mock.calls[0]![0]).toEqual([
      { slug: 'a', marketInfo: true },
      { slug: 'b', marketInfo: false },
      { slug: 'c', marketInfo: true }
    ])
    const callbackIndex = events.findIndex((event) => event.startsWith('callback:'))
    expect(callbackIndex).toBeGreaterThan(0)
    expect(events.filter((event) => event.startsWith('info:'))).toHaveLength(3)
    expect(events.slice(0, callbackIndex).every((event) => event.startsWith('info:'))).toBe(true)
    expect(events.slice(callbackIndex + 1).every((event) => event.startsWith('classify:') || event.startsWith('interpret:'))).toBe(true)
    // 判 false 的 #话题二 不再问其余 6 问、不解读。
    expect(events.some((event) => event === 'classify:#话题二')).toBe(false)
    expect(events.some((event) => event === 'interpret:#话题二')).toBe(false)
  })

  it('market-info 未判/失败：回调收到 undefined，不继续问其余问题、不解读、留 pending', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      failFor: (system, tag) => tag === '#话题一' && system.includes('有没有市场信息')
    })
    const onMarketInfoDecided = vi.fn()
    const summary = await processSquareHotTopicsBatch({
      store, askLocal: ask, askAgent: ask, now: NOW, onMarketInfoDecided
    })
    expect(onMarketInfoDecided.mock.calls[0]![0]).toEqual([
      { slug: 'a', marketInfo: undefined },
      { slug: 'b', marketInfo: true },
      { slug: 'c', marketInfo: true }
    ])
    expect(summary).toMatchObject({ pending: 3, classified: 2, failed: 1 })
    const a = store.listTopicStates().find((state) => state.slug === 'a')!
    expect(a.classifyState).toBe('pending')
    expect(a.interpretedState).toBe('none')
    expect(a.classificationJson).toBeUndefined()
  })

  it('回调抛错只 log，不拦后续分类与解读', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题二': '4' } })
    const log = vi.fn()
    const summary = await processSquareHotTopicsBatch({
      store, askLocal: ask, askAgent: ask, now: NOW, log,
      onMarketInfoDecided: async () => { throw new Error('ledger-down') }
    })
    expect(summary).toMatchObject({ classified: 3, interpreted: 3, failed: 0 })
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.market-info'
    }))
  })
})
