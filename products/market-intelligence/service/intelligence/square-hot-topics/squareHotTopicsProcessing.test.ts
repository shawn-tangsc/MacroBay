import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import { buildSquareHotTopicsClassifyMessages, buildSquareHotTopicsInterpretMessages, parseSquareHotTopicsClassifyOutput } from './squareHotTopicsPrompts'
import { processSquareHotTopicsBatch } from './squareHotTopicsProcessing'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'
const CAPTURE: SquareHotTopicsCapture = {
  capturedAt: '2026-12-07T02:00:00.000Z',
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

const PARAGRAPHS = ['在争什么的一句话。', '凭什么这么热的一句话。', '什么情况就凉了的一句话。']

describe('热点线第二段：批量分类 → 阈值 → 三段解读', () => {
  it('一批三条里坏一条：另两条 classified、坏的那条 classify-invalid 且保持 pending；只调一次', async () => {
    const store = storeWithCapture()
    const classify = vi.fn(async () => ({
      ok: true as const,
      raw: {
        items: [
          { slug: 'a', eventKind: 'policy', importance: 3, why: '只是板块讨论' },
          { slug: 'b', eventKind: 'not-a-kind', importance: 4 }, // 坏：事件类不在闭集
          { slug: 'c', eventKind: 'other', importance: 5, why: '市场级争议' }
        ]
      }
    }))
    const interpret = vi.fn(async () => ({ ok: true as const, raw: { paragraphs: PARAGRAPHS } }))
    const summary = await processSquareHotTopicsBatch({ store, classify, interpret, now: () => '2026-12-07T02:01:00.000Z' })

    // 每批只一次；坏的那条不许把整批作废。
    expect(classify).toHaveBeenCalledTimes(1)
    expect(summary).toMatchObject({ classified: 2, rejected: 1, interpreted: 1 })
    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ classifyState: 'classified', importance: 3, interpretedState: 'none' })
    expect(states.get('b')).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-invalid:event-kind' })
    expect(states.get('c')).toMatchObject({ classifyState: 'classified', importance: 5, interpretedState: 'done', eventKind: 'other' })
    // 身份行由代码前置：#话题名 + 链接，来自条目本身（不是标题）。
    expect(states.get('c')?.interpretation?.startsWith('#话题三 · ')).toBe(true)
    expect(states.get('c')?.interpretation).toContain(`${BASE}c`)
    expect(states.get('c')?.interpretation).toContain(PARAGRAPHS[0]!)
    expect(states.get('c')?.interpretedAt).toBe('2026-12-07T02:01:00.000Z')
    // 只有过阈值的 c 做了深解读；a 是 3 档，不出解读。
    expect(interpret).toHaveBeenCalledTimes(1)
  })

  it('阈值：3 档不出三段、4 档出三段；删掉阈值判断就会把 3 档也解读', async () => {
    const store = storeWithCapture()
    const classify = vi.fn(async () => ({
      ok: true as const,
      raw: {
        items: [
          { slug: 'a', eventKind: 'policy', importance: 3 },
          { slug: 'b', eventKind: 'policy', importance: 4 },
          { slug: 'c', eventKind: 'other', importance: 3 }
        ]
      }
    }))
    const interpret = vi.fn(async () => ({ ok: true as const, raw: { paragraphs: PARAGRAPHS } }))
    await processSquareHotTopicsBatch({ store, classify, interpret, now: () => '2026-12-07T02:01:00.000Z' })

    const states = new Map(store.listTopicStates().map((state) => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ classifyState: 'classified', importance: 3, interpretedState: 'none' })
    expect(states.get('b')).toMatchObject({ classifyState: 'classified', importance: 4, interpretedState: 'done' })
    expect(states.get('c')).toMatchObject({ classifyState: 'classified', importance: 3, interpretedState: 'none' })
    expect(interpret).toHaveBeenCalledTimes(1)
    expect(interpret).toHaveBeenCalledWith(expect.objectContaining({ slug: 'b' }), expect.objectContaining({ slug: 'b' }))
  })

  it('整批调用失败：全部留 pending 且记 classify-failed，不静默标成已判', async () => {
    const store = storeWithCapture()
    const classify = vi.fn(async () => ({ ok: false as const, code: 'model-not-ready' }))
    const interpret = vi.fn(async () => ({ ok: true as const, raw: { paragraphs: PARAGRAPHS } }))
    const log = vi.fn()
    const summary = await processSquareHotTopicsBatch({ store, classify, interpret, now: () => '2026-12-07T02:01:00.000Z', log })
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 3, failed: 3, failureCode: 'model-not-ready'
    }))

    expect(summary).toMatchObject({ classifyFailed: true, classified: 0, interpreted: 0 })
    expect(store.listTopicStates().every((state) => state.classifyState === 'pending' && state.reasonCode === 'classify-failed:model-not-ready')).toBe(true)
    expect(interpret).not.toHaveBeenCalled()
  })

  it('零待判也要打一行分类日志，不许静默', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    const log = vi.fn()
    const summary = await processSquareHotTopicsBatch({
      store,
      classify: vi.fn(async () => ({ ok: true as const, raw: { items: [] } })),
      interpret: vi.fn(),
      now: () => '2026-12-07T02:01:00.000Z',
      log
    })
    expect(summary.pending).toBe(0)
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, rejected: 0, interpreted: 0, failed: 0
    }))
  })

  it('提示词复用同一份合格判据，且身份行由代码前置', () => {
    const store = storeWithCapture()
    const topic = store.listTopicStates()[0]!
    const classifyMessages = buildSquareHotTopicsClassifyMessages(store.listTopicStates())
    const classifySystem = classifyMessages.find((message) => message.role === 'system')!.content
    expect(classifySystem).toContain('slug')
    expect(classifySystem).toContain('eventKind')
    expect(classifySystem).toContain('importance')

    const interpretMessages = buildSquareHotTopicsInterpretMessages({
      topic,
      classification: { slug: topic.slug, eventKind: 'policy', importance: 5 },
      peers: store.listTopicStates().slice(1)
    })
    const interpretSystem = interpretMessages.find((message) => message.role === 'system')!.content
    // 五问 / 一票否决 / 长度 / 说不出来也要说：都来自 analysis/newsQualityCriteria.ts。
    expect(interpretSystem).toContain('30 秒读完')
    expect(interpretSystem).toContain('一票否决')
    expect(interpretSystem).toContain('150–250')
    expect(interpretSystem).toContain('说不出来也要说')
    expect(interpretSystem).toContain('prepended by code')
  })

  it('逐条校验：事件类/重要性/缺条各自记码，不拖垮其他条', () => {
    const parsed = parseSquareHotTopicsClassifyOutput({
      items: [
        { slug: 'a', eventKind: 'policy', importance: 4 },
        { slug: 'b', eventKind: 'nope', importance: 4 },
        { slug: 'c', eventKind: 'other', importance: 9 }
      ]
    }, ['a', 'b', 'c', 'd'])
    expect(parsed.items.map((item) => item.slug)).toEqual(['a'])
    expect(parsed.rejected).toEqual([
      { slug: 'b', code: 'classify-invalid:event-kind' },
      { slug: 'c', code: 'classify-invalid:importance' },
      { slug: 'd', code: 'classify-invalid:missing-item' }
    ])
  })
})
