import { describe, expect, it } from 'vitest'

import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import { dailySummarySlotKeyOf } from '../square-hot-topics/squareHotTopicsPatrol'
import { squareHotTopicsNeedsClassify } from '../square-hot-topics/squareHotTopicsProcessing'
import { squareHotTopicsTaskPlan } from './squareHotTopicsTaskPlan'

function state(overrides: Partial<SquareHotTopicTopicState> = {}): SquareHotTopicTopicState {
  return {
    slug: 'a', topicTag: '#A', topicUrl: 'https://www.binance.com/h/a', rank: 1, discussingCount: 100,
    firstSeenAt: '2026-12-10T01:30:00.000Z', lastSeenAt: '2026-12-10T02:00:00.000Z', seenCount: 2,
    classifyState: 'classified', interpretedState: 'none',
    classificationJson: JSON.stringify({ marketInfo: true }),
    ...overrides
  }
}

const plan = (states: readonly SquareHotTopicTopicState[], overrides: Partial<{
  previousTopicUrls: readonly string[]; now: string; timeZone: string; hasDailySummary: (slotKey: string) => boolean
}> = {}) => squareHotTopicsTaskPlan({
  states,
  previousTopicUrls: overrides.previousTopicUrls ?? states.map(item => item.topicUrl),
  now: overrides.now ?? '2026-12-10T02:30:00.000Z',
  timeZone: overrides.timeZone ?? 'Asia/Shanghai',
  hasDailySummary: overrides.hasDailySummary ?? (() => false)
})

describe('#4 热点任务前置判空（同一判据，不跨轮/不合并任务）', () => {
  it('needsClassify：pending 或已分类但缺 marketInfo/坏 JSON 才真；已判 true/false 都假；空榜假', () => {
    expect(squareHotTopicsNeedsClassify([])).toBe(false)
    expect(squareHotTopicsNeedsClassify([state()])).toBe(false)
    expect(squareHotTopicsNeedsClassify([state({ classificationJson: JSON.stringify({ marketInfo: false }) })])).toBe(false)
    expect(squareHotTopicsNeedsClassify([state({ classifyState: 'pending', classificationJson: undefined })])).toBe(true)
    expect(squareHotTopicsNeedsClassify([state({ classificationJson: undefined })])).toBe(true)
    expect(squareHotTopicsNeedsClassify([state({ classificationJson: '{bad' })])).toBe(true)
    expect(plan([state()]).needsClassify).toBe(false)
    expect(plan([state({ classifyState: 'pending', classificationJson: undefined })]).needsClassify).toBe(true)
  })

  it('needsPatrol：无变化且无 worthy 假；有新话题或 worthy 真；worthy 仍需 marketInfo=true 且 importance>=3', () => {
    const noChange = [state()]
    expect(plan(noChange).needsPatrol).toBe(false)
    expect(plan([state({ seenCount: 1 })], { previousTopicUrls: [] }).needsPatrol).toBe(true)
    expect(plan([state({ importance: 3 })], { previousTopicUrls: [state().topicUrl] }).needsPatrol).toBe(true)
    expect(plan([state({ importance: 2 })], { previousTopicUrls: [state().topicUrl] }).needsPatrol).toBe(false)
    expect(plan([state({ importance: 3, classificationJson: JSON.stringify({ marketInfo: false }) })], {
      previousTopicUrls: [state().topicUrl]
    }).needsPatrol).toBe(false)
    expect(plan([state()], { previousTopicUrls: ['https://www.binance.com/h/dropped'] }).needsPatrol).toBe(true)
  })

  it('needsSummary：只在本地 08/12/18 时段前半小时且该时段未写时为真；时区按读者时区', () => {
    expect(dailySummarySlotKeyOf('2026-12-10T00:05:00.000Z', 'Asia/Shanghai')).toBe('2026-12-10T08:00')
    expect(dailySummarySlotKeyOf('2026-12-10T00:35:00.000Z', 'Asia/Shanghai')).toBeUndefined()
    expect(dailySummarySlotKeyOf('2026-12-10T01:00:00.000Z', 'Asia/Shanghai')).toBeUndefined()
    const eight = plan([state()], { now: '2026-12-10T00:05:00.000Z', hasDailySummary: () => false })
    expect(eight.needsSummary).toBe(true)
    expect(eight.summarySlotKey).toBe('2026-12-10T08:00')
    expect(plan([state()], { now: '2026-12-10T00:05:00.000Z', hasDailySummary: (key) => key === '2026-12-10T08:00' }).needsSummary).toBe(false)
    expect(plan([state()], { now: '2026-12-10T00:35:00.000Z' }).needsSummary).toBe(false)
    expect(plan([state()], { now: '2026-12-10T04:00:00.000Z' }).needsSummary).toBe(true)
    expect(plan([state()], { now: '2026-12-10T10:00:00.000Z' }).needsSummary).toBe(true)
    expect(plan([state()], { now: '2026-12-10T00:05:00.000Z', timeZone: 'UTC' }).needsSummary).toBe(false)
  })

  it('空轮不建任务（needsClassify/needsPatrol/needsSummary 全假）但仍可让代码侧证明跑；有活时保留原任务标签', () => {
    const idle = plan([state()], { now: '2026-12-10T02:30:00.000Z' })
    expect(idle).toMatchObject({ needsClassify: false, needsPatrol: false, needsSummary: false })
  })
})
