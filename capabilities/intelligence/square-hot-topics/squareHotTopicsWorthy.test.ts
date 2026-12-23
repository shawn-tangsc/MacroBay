import { afterEach, describe, expect, it } from 'vitest'

import type { SquareHotTopicTopicState, SquareHotTopicsLatest } from './squareHotTopicsStore'
import { buildWorthyTopicsResult, readWorthyTopicsAt, setWorthyTopicsReader } from './squareHotTopicsWorthy'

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
