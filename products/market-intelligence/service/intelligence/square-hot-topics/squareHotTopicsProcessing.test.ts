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
    if (system.includes('属于哪一类事件')) return { ok: true, text: 'policy' }
    if (system.includes('重要性 1–5')) return { ok: true, text: overrides?.importanceByTag?.[tag] ?? '3' }
    if (system.includes('为什么值得看')) return { ok: true, text: '这条值得看' }
    if (system.includes('谁会最关心')) return { ok: true, text: '交易员' }
    if (system.includes('在争什么')) return { ok: true, text: '大家在争这件事' }
    if (system.includes('凭什么这么热')) return { ok: true, text: '排名靠前、讨论数多' }
    if (system.includes('什么情况它就凉了')) return { ok: true, text: '讨论数跌破一半' }
    return { ok: true, text: '' }
  }
  return { ask, calls }
}

const NOW = () => '2026-12-09T02:01:00.000Z'

describe('热点线：纯文本多问、代码拼装', () => {
  it('分类 5 问/条；重要性 ≥4 的再问 3 段；没有 JSON', async () => {
    const store = storeWithCapture()
    const { ask, calls } = makeAsk({ importanceByTag: { '#话题一': '3', '#话题二': '4', '#话题三': '5' } })
    const summary = await processSquareHotTopicsBatch({ store, ask, now: NOW })

    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 2 })
    // 3 条 × 5 问分类 + 2 条 × 3 问解读 = 21 次；每条分类正好 5 次。
    expect(calls).toHaveLength(21)
    for (const tag of ['#话题一', '#话题二', '#话题三']) {
      expect(calls.filter((call) => call.startsWith(`${tag}:`)).length).toBe(tag === '#话题一' ? 5 : 8)
    }
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ classifyState: 'classified', importance: 3, interpretedState: 'none' })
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
    const summary = await processSquareHotTopicsBatch({ store, ask, now: NOW })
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
    const summary = await processSquareHotTopicsBatch({ store, ask, now: NOW })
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
    const summary = await processSquareHotTopicsBatch({ store, ask, now: NOW })
    expect(summary).toMatchObject({ classified: 3, interpreted: 1 })
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ interpretedState: 'failed', reasonCode: 'hot-topic-no-output' })
    expect(states.get('b')).toMatchObject({ interpretedState: 'done' })
  })

  it('零待判也打一行分类日志；正常轮次打 pending/classified/failed/partial/interpreted', async () => {
    const empty = createSquareHotTopicsStore(':memory:')
    const log = vi.fn()
    await processSquareHotTopicsBatch({ store: empty, ask: vi.fn(), now: NOW, log })
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
    }))

    const store = storeWithCapture()
    const { ask } = makeAsk({ importanceByTag: { '#话题二': '4' } })
    await processSquareHotTopicsBatch({ store, ask, now: NOW, log })
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 1
    }))
  })
})
