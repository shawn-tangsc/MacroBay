import { describe, expect, it } from 'vitest'

import { deservesPosting } from '../../../contracts/squareHotTopicsPatrol'
import {
  dailySummarySlotOf,
  deservesPostingOf,
  patrolNeeded,
  summarizeBoardChange,
  worthyTopics
} from './squareHotTopicsPatrol'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'

function state(overrides: Partial<SquareHotTopicTopicState>): SquareHotTopicTopicState {
  return {
    slug: 'a',
    topicTag: '#A',
    topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/a',
    rank: 1,
    discussingCount: 100,
    firstSeenAt: '2026-12-10T00:00:00.000Z',
    lastSeenAt: '2026-12-10T00:30:00.000Z',
    seenCount: 1,
    classifyState: 'classified',
    interpretedState: 'none',
    ...overrides
  }
}

describe('值得发帖：一处判据（契约）', () => {
  it('深读 + 重要性过线 + 市场影响是 + 上升期 → true', () => {
    expect(deservesPosting({ deepRead: true, importance: 3, marketImpact: true, rising: true })).toBe(true)
  })

  it('任一条件不满足 → false，不是靠阈值拼出来的', () => {
    expect(deservesPosting({ deepRead: false, importance: 5, marketImpact: true, rising: true })).toBe(false)
    expect(deservesPosting({ deepRead: true, importance: 2, marketImpact: true, rising: true })).toBe(false)
    expect(deservesPosting({ deepRead: true, importance: 5, marketImpact: false, rising: true })).toBe(false)
    expect(deservesPosting({ deepRead: true, importance: 5, marketImpact: true, rising: false })).toBe(false)
  })

  it('从话题状态取四输入：靠 classification JSON 的市场影响与自身涨势', () => {
    const hot = state({
      importance: 4,
      classificationJson: JSON.stringify({ marketImpact: true, deepRead: true }),
      discussingPrev: 100,
      discussingCount: 220
    })
    expect(deservesPostingOf(hot)).toBe(true)
    expect(deservesPostingOf({ ...hot, classificationJson: JSON.stringify({ marketImpact: false }) })).toBe(false)
    expect(deservesPostingOf({ ...hot, importance: 2 })).toBe(false)
    expect(deservesPostingOf({ ...hot, discussingPrev: 100, discussingCount: 110 })).toBe(false)
  })
})

describe('榜单变化摘要与巡榜闸', () => {
  it('新进榜 / 掉榜 / 讨论数跃升 / 名次前进都记进摘要', () => {
    const a = state({ slug: 'a', topicUrl: 'https://x/a', seenCount: 1 })
    const b = state({ slug: 'b', topicUrl: 'https://x/b', seenCount: 3, discussingPrev: 100, discussingCount: 160 })
    const c = state({ slug: 'c', topicUrl: 'https://x/c', seenCount: 3, rank: 2, rankPrev: 6 })
    const change = summarizeBoardChange([a, b, c], ['https://x/c', 'https://x/d'])
    expect(change.newTopics).toEqual(['a'])
    expect([...change.surges].sort()).toEqual(['b', 'c'])
    expect(change.dropped).toEqual(['https://x/d'])
    expect(change.changed).toBe(true)
  })

  it('没有新进、掉榜、跃升 → 摘要为无变化', () => {
    const change = summarizeBoardChange([state({ seenCount: 2, discussingPrev: 100, discussingCount: 110 })], [
      'https://www.binance.com/zh-CN/square/hashtag/a'
    ])
    expect(change).toMatchObject({ newTopics: [], dropped: [], surges: [], changed: false })
  })

  it('无变化且无值得深读 → 不叫申猴；有变化或有值得深读 → 叫', () => {
    const flat = summarizeBoardChange([state({ seenCount: 2 })], [state({}).topicUrl])
    expect(patrolNeeded(flat, worthyTopics([state({ importance: 2 })]))).toBe(false)
    expect(patrolNeeded(flat, worthyTopics([state({ importance: 3 })]))).toBe(true)
    const changed = summarizeBoardChange([state({ seenCount: 1 })], [])
    expect(patrolNeeded(changed, [])).toBe(true)
  })
})

describe('每日三次综述的时段（8/12/18，读者时区）', () => {
  it('三个时段各认一次，半小时后不再认', () => {
    expect(dailySummarySlotOf('2026-12-10T00:00:00.000Z', 'Asia/Shanghai')).toBe('08:00')
    expect(dailySummarySlotOf('2026-12-10T00:29:00.000Z', 'Asia/Shanghai')).toBe('08:00')
    expect(dailySummarySlotOf('2026-12-10T00:30:00.000Z', 'Asia/Shanghai')).toBeUndefined()
    expect(dailySummarySlotOf('2026-12-10T04:00:00.000Z', 'Asia/Shanghai')).toBe('12:00')
    expect(dailySummarySlotOf('2026-12-10T10:00:00.000Z', 'Asia/Shanghai')).toBe('18:00')
    expect(dailySummarySlotOf('2026-12-10T10:30:00.000Z', 'Asia/Shanghai')).toBeUndefined()
    expect(dailySummarySlotOf('2026-12-10T01:00:00.000Z', 'Asia/Shanghai')).toBeUndefined()
  })

  it('按传入时区算，不是按 UTC 写死', () => {
    expect(dailySummarySlotOf('2026-12-10T12:00:00.000Z', 'UTC')).toBe('12:00')
    expect(dailySummarySlotOf('2026-12-10T12:00:00.000Z', 'Asia/Shanghai')).toBeUndefined()
  })
})
