import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import type { SquareHotTopicsAskPort } from './squareHotTopicsProcessing'
import { runSquareHotTopicsDailySummary, runSquareHotTopicsPatrol } from './squareHotTopicsPatrolRun'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'

function capture(at: string, items: Array<{ rank: number; tag: string; discussing?: number }>): SquareHotTopicsCapture {
  return {
    capturedAt: at,
    sourcePage: 'https://www.binance.com/zh-CN/square/trends',
    items: items.map((item) => ({
      rank: item.rank,
      topicTag: item.tag,
      topicUrl: `${BASE}${item.tag.replace('#', '')}`,
      ...(item.discussing === undefined ? {} : { discussingCount: item.discussing })
    }))
  }
}

const NOW = '2026-12-10T02:00:00.000Z'

/** 2026-12-24：worthy/值得发帖只认 marketInfo === true（有市场信息）。 */
const withMarketInfo = (input: { importance: number; marketImpact: boolean }) => ({ ...input, marketInfo: true })

function answerWith(text: string): { ask: SquareHotTopicsAskPort; calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn(async () => ({ ok: true as const, text }))
  return { ask: calls as unknown as SquareHotTopicsAskPort, calls }
}

function failWith(code: string): { ask: SquareHotTopicsAskPort; calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn(async () => ({ ok: false as const, code }))
  return { ask: calls as unknown as SquareHotTopicsAskPort, calls }
}

describe('巡榜：无变化不叫申猴，有变化一轮只叫一次', () => {
  it('无变化且无值得深读 → 零调用、只落摘要', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T01:30:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    store.replaceCapture(capture('2026-12-10T02:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 110 }]))
    store.applyTopicClassification({ slug: 'A', classification: { importance: 2 }, interpretedState: 'none' })
    const { ask, calls } = answerWith('不该被调用')
    const result = await runSquareHotTopicsPatrol({ store, askAgent: ask, now: () => NOW })
    expect(result).toMatchObject({ called: false, worthy: 0 })
    expect(calls).toHaveBeenCalledTimes(0)
    expect(store.listPatrolRounds()).toHaveLength(1)
    expect(store.listPatrolRounds()[0]).toMatchObject({ agentCalled: false, postWorthySnapshot: [] })
  })

  it('有值得深读 → 一轮一次调用，三段与发帖标记写回', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T01:30:00.000Z', [{ rank: 3, tag: '#A', discussing: 100 }, { rank: 2, tag: '#B', discussing: 50 }]))
    store.replaceCapture(capture('2026-12-10T02:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 220 }, { rank: 2, tag: '#B', discussing: 50 }]))
    store.applyTopicClassification({ slug: 'A', classification: withMarketInfo({ importance: 4, marketImpact: true }), interpretedState: 'none' })
    store.applyTopicClassification({ slug: 'B', classification: { importance: 2, marketImpact: false }, interpretedState: 'none' })
    const { ask, calls } = answerWith([
      '## #A',
      '在争什么：大家在争这条资金流会不会持续。',
      '凭什么这么热：排名从第三到第一、讨论数翻倍。',
      '什么情况凉了：讨论数跌回一半以下。',
      '发帖理由：资金流方向明确，读者关心。'
    ].join('\n'))
    const result = await runSquareHotTopicsPatrol({ store, askAgent: ask, now: () => NOW })

    expect(result).toMatchObject({ called: true, worthy: 1 })
    expect(calls).toHaveBeenCalledTimes(1)
    const a = store.listTopicStates().find((state) => state.slug === 'A')!
    expect(a.postWorthy).toBe(true)
    expect(a.postReason).toBe('资金流方向明确，读者关心。')
    expect(a.interpretation).toContain('大家在争这条资金流会不会持续')
    expect(a.deepReadAt).toBe(NOW)
    const b = store.listTopicStates().find((state) => state.slug === 'B')!
    expect(b.postWorthy).not.toBe(true)
    const round = store.listPatrolRounds()[0]!
    expect(round.postWorthySnapshot).toHaveLength(1)
    expect(round.postWorthySnapshot[0]).toMatchObject({ slug: 'A', reason: '资金流方向明确，读者关心。', importance: 4, marketImpact: true, rising: true })
    expect(round.failureCode).toBeUndefined()
  })

  it('本地分类模型不可用：这一轮没判，落 failure_code 而不是「没变化」', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T01:30:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    store.replaceCapture(capture('2026-12-10T02:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    const { ask, calls } = answerWith('不该被调用')
    const result = await runSquareHotTopicsPatrol({
      store,
      askAgent: ask,
      now: () => NOW,
      localModelFailure: 'model-unavailable'
    })
    expect(result.called).toBe(false)
    expect(calls).toHaveBeenCalledTimes(0)
    const round = store.listPatrolRounds()[0]!
    expect(round.agentCalled).toBe(false)
    expect(round.failureCode).toBe('model-unavailable')
    expect(round.interpretation).toBeUndefined()
  })

  it('本地模型可用时不落 failure_code（同一轮无变化）', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T01:30:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    store.replaceCapture(capture('2026-12-10T02:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    const { ask } = answerWith('不该被调用')
    await runSquareHotTopicsPatrol({ store, askAgent: ask, now: () => NOW })
    expect(store.listPatrolRounds()[0]!.failureCode).toBeUndefined()
  })

  it('叫了申猴但没读出 → 落 failure_code，判读为空', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T01:30:00.000Z', [{ rank: 3, tag: '#A', discussing: 100 }]))
    store.replaceCapture(capture('2026-12-10T02:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 220 }]))
    store.applyTopicClassification({ slug: 'A', classification: withMarketInfo({ importance: 4, marketImpact: true }), interpretedState: 'none' })
    const { ask } = failWith('model-timeout')
    const result = await runSquareHotTopicsPatrol({ store, askAgent: ask, now: () => NOW })
    expect(result.called).toBe(true)
    const round = store.listPatrolRounds()[0]!
    expect(round.failureCode).toBe('model-timeout')
    expect(round.interpretation).toBeUndefined()
    expect(round.postWorthySnapshot.map((entry) => entry.slug)).toContain('A')
  })
})

describe('每日三次综述：按本地日期+时段去重', () => {
  it('8/12/18 各一次，同一时段不重复调模型', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture('2026-12-10T00:00:00.000Z', [{ rank: 1, tag: '#A', discussing: 100 }]))
    const { ask, calls } = answerWith('今天热点集中在资金流与 ETF。')
    const run = (now: string) => runSquareHotTopicsDailySummary({ store, askAgent: ask, now: () => now, timeZone: 'Asia/Shanghai' })

    expect((await run('2026-12-10T00:00:00.000Z')).slot).toBe('08:00')
    expect((await run('2026-12-10T00:10:00.000Z')).called).toBe(false)
    expect((await run('2026-12-10T04:00:00.000Z')).slot).toBe('12:00')
    expect((await run('2026-12-10T10:00:00.000Z')).slot).toBe('18:00')
    expect(calls).toHaveBeenCalledTimes(3)
    expect(store.listDailySummaries()).toHaveLength(3)
    expect(store.listDailySummaries()[0]?.summary).toBe('今天热点集中在资金流与 ETF。')
    // 非时段不触发。
    expect((await run('2026-12-10T01:00:00.000Z')).called).toBe(false)
    expect(calls).toHaveBeenCalledTimes(3)
  })
})
