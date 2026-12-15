import { describe, expect, it } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import {
  planSquareHotTopicsLifecycle,
  squareHotTopicSlug,
  type SquareHotTopicPreviousState
} from './squareHotTopicsLifecycle'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'
const FIRST_SEEN = '2026-12-07T00:00:00.000Z'

function row(rank: number, slug: string, discussingCount: number, title = `#${slug}`) {
  return { rank, topicTag: title, topicUrl: `${BASE}${slug}`, discussingCount }
}

function capture(capturedAt: string, items: ReturnType<typeof row>[]): SquareHotTopicsCapture {
  return { capturedAt, sourcePage: 'https://www.binance.com/zh-CN/square/trends', items }
}

function previous(input: {
  slug: string
  rank: number
  discussingCount: number
  discussingFirst: number
  firstSeenAt?: string
  seenCount?: number
  topicTag?: string
}): SquareHotTopicPreviousState {
  return {
    slug: input.slug,
    topicTag: input.topicTag ?? `#${input.slug}`,
    rank: input.rank,
    discussingCount: input.discussingCount,
    firstSeenAt: input.firstSeenAt ?? FIRST_SEEN,
    seenCount: input.seenCount ?? 1,
    discussingFirst: input.discussingFirst,
    classifyState: 'classified',
    interpretedState: 'done'
  }
}

describe('热点状态机：新 / 仅更新 / 重判（2026-12-07）', () => {
  it('新话题出现、老话题消失、老话题升级：三组各自正确，消失的不进任何组', () => {
    const plan = planSquareHotTopicsLifecycle({
      previous: [
        previous({ slug: 'a', rank: 1, discussingCount: 100, discussingFirst: 100 }),
        previous({ slug: 'b', rank: 2, discussingCount: 50, discussingFirst: 50 })
      ],
      current: capture('2026-12-07T02:00:00.000Z', [
        row(1, 'b', 120),
        row(3, 'c', 10)
      ])
    })
    expect(plan.newTopics.map((state) => state.slug)).toEqual(['c'])
    expect(plan.updatedTopics.map((state) => state.slug)).toEqual(['b'])
    expect(plan.reclassifyTopics.map((state) => state.slug)).toEqual(['b'])
    expect(plan.reclassifyTopics[0]!.reclassifyReason).toBe('discussing-doubled')
    // 消失的 a 不在任何组里：这一层不制造「掉榜」。
    expect([...plan.newTopics, ...plan.updatedTopics].map((state) => state.slug)).toEqual(['c', 'b'])
    expect(plan.updatedTopics[0]).toMatchObject({
      firstSeenAt: FIRST_SEEN,
      lastSeenAt: '2026-12-07T02:00:00.000Z',
      seenCount: 2,
      rankPrev: 2,
      discussingPrev: 50,
      classifyState: 'pending'
    })
    expect(plan.newTopics[0]).toMatchObject({
      firstSeenAt: '2026-12-07T02:00:00.000Z',
      lastSeenAt: '2026-12-07T02:00:00.000Z',
      seenCount: 1,
      discussingFirst: 10,
      classifyState: 'pending',
      interpretedState: 'none'
    })
  })

  it('身份只认 slug：同标题不同 slug 是两件事，不许按标题合并', () => {
    const plan = planSquareHotTopicsLifecycle({
      previous: [previous({ slug: 'slug-a', rank: 1, discussingCount: 100, discussingFirst: 100, topicTag: '#same title' })],
      // 同一个标题，但话题换了 slug——按标题比对会把它当成老话题。
      current: capture('2026-12-07T02:00:00.000Z', [row(1, 'slug-b', 110, '#same title')])
    })
    expect(plan.newTopics.map((state) => state.slug)).toEqual(['slug-b'])
    expect(plan.updatedTopics).toEqual([])
    expect(plan.reclassifyTopics).toEqual([])
  })

  it('三条重判判据各一条：讨论数较首次翻倍 / 进入前三 / 上升 ≥5 位', () => {
    const at = '2026-12-07T02:00:00.000Z'
    const doubled = planSquareHotTopicsLifecycle({
      previous: [previous({ slug: 'd', rank: 5, discussingCount: 100, discussingFirst: 100 })],
      current: capture(at, [row(5, 'd', 200)])
    })
    expect(doubled.reclassifyTopics.map((state) => state.reclassifyReason)).toEqual(['discussing-doubled'])

    const topThree = planSquareHotTopicsLifecycle({
      previous: [previous({ slug: 't', rank: 5, discussingCount: 100, discussingFirst: 100 })],
      current: capture(at, [row(3, 't', 100)])
    })
    expect(topThree.reclassifyTopics.map((state) => state.reclassifyReason)).toEqual(['top-three'])

    const rankUp = planSquareHotTopicsLifecycle({
      previous: [previous({ slug: 'r', rank: 10, discussingCount: 100, discussingFirst: 100 })],
      current: capture(at, [row(5, 'r', 100)])
    })
    expect(rankUp.reclassifyTopics.map((state) => state.reclassifyReason)).toEqual(['rank-up-5'])
  })

  it('三条都不满足就只更新、不重判；已在顶部的不因「在前三」再判', () => {
    const plan = planSquareHotTopicsLifecycle({
      previous: [previous({ slug: 'x', rank: 3, discussingCount: 100, discussingFirst: 100 })],
      current: capture('2026-12-07T02:00:00.000Z', [row(2, 'x', 100)])
    })
    expect(plan.updatedTopics).toHaveLength(1)
    expect(plan.reclassifyTopics).toEqual([])
    expect(plan.updatedTopics[0]!.classifyState).toBe('classified')
  })

  it('slug 从话题链接取，取不到不拿标题兜底', () => {
    expect(squareHotTopicSlug('https://www.binance.com/zh-CN/square/hashtag/abc')).toBe('abc')
    expect(squareHotTopicSlug('/zh-CN/square/hashtag/abc')).toBe('abc')
    expect(squareHotTopicSlug('https://www.binance.com/zh-CN/square')).toBeUndefined()
  })
})
