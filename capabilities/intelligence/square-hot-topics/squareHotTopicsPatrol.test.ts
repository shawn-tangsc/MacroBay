import { describe, expect, it } from 'vitest'

import { deservesPosting } from '../contracts/squareHotTopicsPatrol'
import {
  dailySummarySlotOf,
  deservesPostingOf,
  hotTopicMomentumOf,
  isUselessHotTopic,
  isRisingTopic,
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
      classificationJson: JSON.stringify({ marketImpact: true, deepRead: true, marketInfo: true }),
      discussingPrev: 100,
      discussingCount: 220
    })
    expect(deservesPostingOf(hot)).toBe(true)
    expect(deservesPostingOf({ ...hot, classificationJson: JSON.stringify({ marketImpact: false, marketInfo: true }) })).toBe(false)
    expect(deservesPostingOf({ ...hot, importance: 2 })).toBe(false)
    // 老话题（seenCount>1）且浏览数只涨 10%：不是上升期。
    expect(deservesPostingOf({ ...hot, seenCount: 2, discussingPrev: 100, discussingCount: 110 })).toBe(false)
  })
})

describe('榜单变化摘要与巡榜闸', () => {
  it('新进榜 / 掉榜 / 浏览数跃升 / 名次前进都记进摘要', () => {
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
    expect(patrolNeeded(flat, worthyTopics([state({ importance: 3, classificationJson: JSON.stringify({ marketInfo: true }) })]))).toBe(true)
    const changed = summarizeBoardChange([state({ seenCount: 1 })], [])
    expect(patrolNeeded(changed, [])).toBe(true)
  })
})

describe('上升期判据（2026-12-24：新上榜 / 首次抓到算上升）', () => {
  const worthyBase = {
    importance: 4,
    classificationJson: JSON.stringify({ marketImpact: true, deepRead: true, marketInfo: true })
  } as const

  it('新上榜（seenCount<=1）或无上轮可比 → rising true，首轮 worthy 可成立', () => {
    const fresh = state({ seenCount: 1, ...worthyBase })
    expect(isRisingTopic(fresh)).toBe(true)
    expect(deservesPostingOf(fresh)).toBe(true)
    // 老话题但无上轮可比读数（例如采集停摆后恢复）：同样按上升处理。
    const noPrev = state({ seenCount: 2, discussingPrev: undefined, rankPrev: undefined, ...worthyBase })
    expect(isRisingTopic(noPrev)).toBe(true)
    expect(deservesPostingOf(noPrev)).toBe(true)
  })

  it('老话题不涨不算 rising、不 worthy', () => {
    const flat = state({
      seenCount: 3,
      discussingPrev: 100,
      discussingCount: 110,
      rank: 2,
      rankPrev: 2,
      ...worthyBase
    })
    expect(isRisingTopic(flat)).toBe(false)
    expect(deservesPostingOf(flat)).toBe(false)
  })

  it('老话题浏览数涨 ≥50% 或名次升 ≥5 仍算 rising', () => {
    expect(isRisingTopic(state({ seenCount: 3, discussingPrev: 100, discussingCount: 150, rank: 5, rankPrev: 5 }))).toBe(true)
    expect(isRisingTopic(state({ seenCount: 3, discussingPrev: 100, discussingCount: 110, rank: 2, rankPrev: 7 }))).toBe(true)
    // 名次升 3 名（现行阈）仍算；仅升 2 名不算。
    expect(isRisingTopic(state({ seenCount: 3, discussingPrev: 100, discussingCount: 110, rank: 3, rankPrev: 6 }))).toBe(true)
    expect(isRisingTopic(state({ seenCount: 3, discussingPrev: 100, discussingCount: 110, rank: 3, rankPrev: 5 }))).toBe(false)
  })

  it('首轮 10 条全为新上榜 → 每条都 rising，worthy 判据不再全 0', () => {
    const states = Array.from({ length: 10 }, (_, index) =>
      state({ slug: `t${index}`, seenCount: 1, ...worthyBase })
    )
    expect(states.every((entry) => deservesPostingOf(entry))).toBe(true)
  })

  it('无市场信息的热点（教程/活动/新手科普）不算 worthy、不值得发帖', () => {
    const useless = state({
      importance: 4,
      seenCount: 1,
      classificationJson: JSON.stringify({ marketImpact: true, marketInfo: false })
    })
    expect(isUselessHotTopic(useless)).toBe(true)
    expect(worthyTopics([useless])).toHaveLength(0)
    expect(deservesPostingOf(useless)).toBe(false)
  })

  it('marketInfo 缺席（未判）暂不算 worthy，但不等于 false（补判后有 → 恢复）', () => {
    const unknown = state({
      importance: 4,
      seenCount: 1,
      classificationJson: JSON.stringify({ marketImpact: true })
    })
    expect(isUselessHotTopic(unknown)).toBe(false)
    expect(worthyTopics([unknown])).toHaveLength(0)
    expect(deservesPostingOf(unknown)).toBe(false)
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

describe('hotTopicMomentumOf：热点势能信号（§9.11，2026-12-24）', () => {
  it('新进榜：newlyListed=true、rising=true；没有上轮读数时 prev/delta 字段都不出现（不补 0）', () => {
    const momentum = hotTopicMomentumOf(state({ seenCount: 1, discussingCount: 120 }))
    expect(momentum).toEqual({
      seenCount: 1,
      firstSeenAt: '2026-12-10T00:00:00.000Z',
      lastSeenAt: '2026-12-10T00:30:00.000Z',
      newlyListed: true,
      rising: true
    })
    expect('rankPrev' in momentum).toBe(false)
    expect('rankDelta' in momentum).toBe(false)
    expect('discussingPrev' in momentum).toBe(false)
    expect('discussingDelta' in momentum).toBe(false)
  })

  it('上升：浏览数较上轮 ≥1.5 倍或名次前进 ≥3；delta 正数=上升/增加', () => {
    const byCount = hotTopicMomentumOf(state({ seenCount: 2, discussingPrev: 100, discussingCount: 160, rankPrev: 5, rank: 4 }))
    expect(byCount).toMatchObject({
      newlyListed: false, rising: true, rankPrev: 5, rankDelta: 1, discussingPrev: 100, discussingDelta: 60
    })
    const byRank = hotTopicMomentumOf(state({ seenCount: 3, discussingPrev: 100, discussingCount: 110, rankPrev: 6, rank: 3 }))
    expect(byRank).toMatchObject({ rising: true, rankDelta: 3, discussingDelta: 10 })
  })

  it('平稳与回落：rising=false；delta 为 0 或负数也照实给', () => {
    const flat = hotTopicMomentumOf(state({ seenCount: 3, discussingPrev: 100, discussingCount: 110, rankPrev: 2, rank: 2 }))
    expect(flat).toMatchObject({ newlyListed: false, rising: false, rankDelta: 0, discussingDelta: 10 })
    const falling = hotTopicMomentumOf(state({ seenCount: 4, discussingPrev: 200, discussingCount: 120, rankPrev: 1, rank: 3 }))
    expect(falling).toMatchObject({ newlyListed: false, rising: false, rankDelta: -2, discussingDelta: -80 })
  })

  it('缺 discussingCount 或上轮读数时只给能算的字段，不补 0', () => {
    const noCount = hotTopicMomentumOf(state({ seenCount: 2, discussingCount: undefined, discussingPrev: 100, rankPrev: 2, rank: 2 }))
    expect(noCount).toMatchObject({ discussingPrev: 100, rankPrev: 2, rankDelta: 0 })
    expect('discussingDelta' in noCount).toBe(false)
    const noPrev = hotTopicMomentumOf(state({ seenCount: 2, discussingCount: 120 }))
    expect('discussingPrev' in noPrev).toBe(false)
    expect('discussingDelta' in noPrev).toBe(false)
    expect('rankPrev' in noPrev).toBe(false)
    expect('rankDelta' in noPrev).toBe(false)
    // seenCount>1 且无 prev：现行 isRisingTopic 按首见算上升；newlyListed 仍只看 seenCount===1。
    expect(noPrev.newlyListed).toBe(false)
    expect(noPrev.rising).toBe(true)
  })
})
