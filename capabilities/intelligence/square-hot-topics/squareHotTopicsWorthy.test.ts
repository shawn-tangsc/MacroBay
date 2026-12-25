import { afterEach, describe, expect, it } from 'vitest'

import type { SquareHotTopicTopicState, SquareHotTopicsLatest } from './squareHotTopicsStore'
import {
  buildHotTopicBoardResult,
  buildWorthyTopicsResult,
  readHotTopicBoardAt,
  readWorthyTopicsAt,
  setHotTopicBoardReader,
  setWorthyTopicsReader
} from './squareHotTopicsWorthy'

const NOW = '2026-12-24T04:00:00.000Z'

function state(overrides: Partial<SquareHotTopicTopicState> = {}): SquareHotTopicTopicState {
  return {
    slug: 'Alpha',
    topicTag: '#Alpha',
    topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha',
    rank: 1,
    firstSeenAt: '2026-12-24T03:30:00.000Z',
    lastSeenAt: '2026-12-24T03:30:00.000Z',
    seenCount: 1,
    classifyState: 'classified',
    interpretedState: 'done',
    interpretation: '三段解读',
    interpretedAt: '2026-12-24T03:45:00.000Z',
    postWorthy: true,
    postReason: '热度上升',
    classificationJson: JSON.stringify({ marketInfo: true }),
    ...overrides
  }
}

function latest(overrides: Partial<SquareHotTopicsLatest> = {}): SquareHotTopicsLatest {
  return {
    capture: {
      capturedAt: '2026-12-24T03:30:00.000Z',
      sourcePage: 'https://www.binance.com/en/square/trends',
      items: []
    },
    stale: false,
    ...overrides
  }
}

function source(latestValue: SquareHotTopicsLatest | undefined, states: readonly SquareHotTopicTopicState[]) {
  return { readLatest: () => latestValue, listTopicStates: () => states }
}

describe('buildWorthyTopicsResult：申猴 worthy 话题读口（§9.6，2026-12-24）', () => {
  it('没抓到过 → empty / not-captured（不是空列表）', () => {
    expect(buildWorthyTopicsResult(source(undefined, []), NOW)).toEqual({ state: 'empty', cause: 'not-captured' })
  })

  it('抓到过但没有 worthy → empty / no-worthy', () => {
    expect(buildWorthyTopicsResult(source(latest(), [state({ postWorthy: false })]), NOW))
      .toEqual({ state: 'empty', cause: 'no-worthy' })
  })

  it('只出 postWorthy=true 且解读完成（done + interpretedAt + interpretation）的话题，不补半条', () => {
    const result = buildWorthyTopicsResult(source(latest(), [
      state(),
      state({ slug: 'Beta', topicTag: '#Beta', rank: 2, postWorthy: false }),
      state({ slug: 'Gamma', interpretedState: 'pending' }),
      state({ slug: 'Delta', interpretedState: 'none', interpretedAt: undefined }),
      state({ slug: 'Epsilon', interpretedAt: '   ' }),
      state({ slug: 'Zeta', interpretation: '  ' })
    ]), NOW)
    expect(result).toEqual({
      state: 'available',
      capturedAt: '2026-12-24T03:30:00.000Z',
      stale: false,
      items: [{
        slug: 'Alpha',
        topicTag: '#Alpha',
        topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha',
        rank: 1,
        seenCount: 1,
        firstSeenAt: '2026-12-24T03:30:00.000Z',
        lastSeenAt: '2026-12-24T03:30:00.000Z',
        newlyListed: true,
        rising: true,
        interpretation: '三段解读',
        postReason: '热度上升',
        interpretedAt: '2026-12-24T03:45:00.000Z'
      }]
    })
  })

  it('stale 照实返回（旧榜仍给 items，由读方跳过，不在这里改写成空）', () => {
    const result = buildWorthyTopicsResult(source(latest({ stale: true }), [state()]), NOW)
    expect(result).toMatchObject({ state: 'available', stale: true })
  })

  it('可选字段缺席就不出现（不写 0 / 空串占位）', () => {
    const result = buildWorthyTopicsResult(source(latest(), [
      state({ discussingCount: undefined, importance: undefined, eventKind: undefined, postReason: undefined })
    ]), NOW)
    if (result.state !== 'available') throw new Error('expected available')
    const item = result.items[0]!
    expect('discussingCount' in item).toBe(false)
    expect('importance' in item).toBe(false)
    expect('eventKind' in item).toBe(false)
    expect('postReason' in item).toBe(false)
    expect('rankPrev' in item).toBe(false)
    expect('rankDelta' in item).toBe(false)
    expect('discussingPrev' in item).toBe(false)
    expect('discussingDelta' in item).toBe(false)
  })

  it('worthy item 带势能字段：上轮排名/浏览数与 delta 照实带出（§9.11）', () => {
    const result = buildWorthyTopicsResult(source(latest(), [
      state({ seenCount: 2, rankPrev: 3, rank: 2, discussingPrev: 100, discussingCount: 160 })
    ]), NOW)
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items[0]).toMatchObject({
      slug: 'Alpha',
      seenCount: 2,
      newlyListed: false,
      rising: true,
      rankPrev: 3,
      rankDelta: 1,
      discussingPrev: 100,
      discussingDelta: 60
    })
  })

  it('只返回 marketInfo===true：false（教程/活动/新手科普）与未判都不返回', () => {
    const result = buildWorthyTopicsResult(source(latest(), [
      state(),
      state({ slug: 'NoInfo', postWorthy: true, classificationJson: JSON.stringify({ marketInfo: false }) }),
      state({ slug: 'Unknown', postWorthy: true, classificationJson: undefined })
    ]), NOW)
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items.map((item) => item.slug)).toEqual(['Alpha'])
  })

  it('worthy 读口带 proof 与 proofEligible（供新候选核对 eligible=1；既有候选补写仍可用 proof）', () => {
    const proof = {
      sourceName: 'CoinDesk', sourceUrl: 'https://www.coindesk.com/markets/btc/',
      evidence: 'Bitcoin ETF inflows returned.', evidenceKind: 'fetched-article' as const,
      fetchedAt: '2026-12-24T03:40:00.000Z'
    }
    const base = {
      readLatest: () => latest(),
      listTopicStates: () => [state()],
      proofOf: () => proof
    }
    const eligible = buildWorthyTopicsResult({ ...base, proofEligibleOf: () => true }, NOW)
    if (eligible.state !== 'available') throw new Error('expected available')
    expect(eligible.items[0]).toMatchObject({ proof, proofEligible: true })
    const ineligible = buildWorthyTopicsResult({ ...base, proofEligibleOf: () => false }, NOW)
    if (ineligible.state !== 'available') throw new Error('expected available')
    expect(ineligible.items[0]).toMatchObject({ proof, proofEligible: false })
  })
})

describe('readWorthyTopicsAt：晚绑定读口（未接上或读库失败都不画成空）', () => {
  afterEach(() => setWorthyTopicsReader(undefined))

  it('未绑定 → unavailable 带原因', () => {
    setWorthyTopicsReader(undefined)
    expect(readWorthyTopicsAt(NOW)).toEqual({ state: 'unavailable', reason: 'worthy-topics-reader-unwired' })
  })

  it('读库抛错 → unavailable 带原因', () => {
    setWorthyTopicsReader(() => { throw new Error('disk I/O error') })
    expect(readWorthyTopicsAt(NOW)).toEqual({ state: 'unavailable', reason: 'disk I/O error' })
  })

  it('绑定后按注入的 now 现读', () => {
    const seen: string[] = []
    setWorthyTopicsReader((now) => {
      seen.push(now)
      return { state: 'empty', cause: 'no-worthy' }
    })
    expect(readWorthyTopicsAt(NOW)).toEqual({ state: 'empty', cause: 'no-worthy' })
    expect(seen).toEqual([NOW])
  })
})

describe('buildHotTopicBoardResult：当前榜只读（§9.11，2026-12-24）', () => {
  it('没抓到过 → empty / not-captured', () => {
    expect(buildHotTopicBoardResult(source(undefined, []), NOW)).toEqual({ state: 'empty', cause: 'not-captured' })
  })

  it('available：当前榜有市场信息的话题（含非 worthy），带势能与 postWorthy/postReason/interpretedAt，不带 interpretation 全文', () => {
    const result = buildHotTopicBoardResult(source(latest(), [
      state({ seenCount: 2, rankPrev: 3, rank: 2, discussingPrev: 100, discussingCount: 160 }),
      state({
        slug: 'Beta',
        topicTag: '#Beta',
        topicUrl: 'https://www.binance.com/en/square/hashtag/Beta',
        rank: 2,
        postWorthy: false,
        postReason: undefined,
        interpretation: '不该带出的全文',
        interpretedAt: undefined,
        interpretedState: 'none',
        importance: 2,
        eventKind: 'policy'
      })
    ]), NOW)
    expect(result).toEqual({
      state: 'available',
      capturedAt: '2026-12-24T03:30:00.000Z',
      stale: false,
      items: [
        {
          slug: 'Alpha',
          topicTag: '#Alpha',
          topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha',
          rank: 2,
          rankPrev: 3,
          rankDelta: 1,
          discussingCount: 160,
          discussingPrev: 100,
          discussingDelta: 60,
          seenCount: 2,
          newlyListed: false,
          rising: true,
          postWorthy: true,
          postReason: '热度上升',
          interpretedAt: '2026-12-24T03:45:00.000Z'
        },
        {
          slug: 'Beta',
          topicTag: '#Beta',
          topicUrl: 'https://www.binance.com/en/square/hashtag/Beta',
          rank: 2,
          seenCount: 1,
          newlyListed: true,
          rising: true,
          importance: 2,
          eventKind: 'policy',
          postWorthy: false
        }
      ]
    })
    const first = (result as { items: readonly Record<string, unknown>[] }).items[0]!
    expect('interpretation' in first).toBe(false)
    expect('firstSeenAt' in first).toBe(false)
    expect('lastSeenAt' in first).toBe(false)
  })

  it('stale 照实返回（90 分钟阈值在库层判，这里不改写成空）', () => {
    expect(buildHotTopicBoardResult(source(latest({ stale: true }), [state()]), NOW))
      .toMatchObject({ state: 'available', stale: true })
  })

  it('只返回有市场信息的话题：false/未判不返回，保留原榜 rank（不重编号）', () => {
    const result = buildHotTopicBoardResult(source(latest(), [
      state({ slug: 'One', rank: 1 }),
      state({ slug: 'Two', rank: 2, classificationJson: JSON.stringify({ marketInfo: false }) }),
      state({ slug: 'Three', rank: 3 }),
      state({ slug: 'Four', rank: 4, classificationJson: undefined }),
      state({ slug: 'Five', rank: 5 })
    ]), NOW)
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items.map((item) => [item.slug, item.rank])).toEqual([['One', 1], ['Three', 3], ['Five', 5]])
  })

  it('有榜但全被过滤 → 仍 available、capturedAt 保留、items 空（不是 not-captured）', () => {
    const result = buildHotTopicBoardResult(source(latest(), [
      state({ slug: 'NoInfo', classificationJson: JSON.stringify({ marketInfo: false }) }),
      state({ slug: 'Unknown', classificationJson: undefined })
    ]), NOW)
    expect(result).toEqual({
      state: 'available',
      capturedAt: '2026-12-24T03:30:00.000Z',
      stale: false,
      items: []
    })
  })
})

describe('readHotTopicBoardAt：晚绑定读口（未接上或读库失败都不画成空）', () => {
  afterEach(() => setHotTopicBoardReader(undefined))

  it('未绑定 → unavailable 带原因', () => {
    setHotTopicBoardReader(undefined)
    expect(readHotTopicBoardAt(NOW)).toEqual({ state: 'unavailable', reason: 'hot-topic-board-reader-unwired' })
  })

  it('读库抛错 → unavailable 带原因', () => {
    setHotTopicBoardReader(() => { throw new Error('disk I/O error') })
    expect(readHotTopicBoardAt(NOW)).toEqual({ state: 'unavailable', reason: 'disk I/O error' })
  })

  it('绑定后按注入的 now 现读', () => {
    const seen: string[] = []
    setHotTopicBoardReader((now) => {
      seen.push(now)
      return { state: 'empty', cause: 'not-captured' }
    })
    expect(readHotTopicBoardAt(NOW)).toEqual({ state: 'empty', cause: 'not-captured' })
    expect(seen).toEqual([NOW])
  })
})
