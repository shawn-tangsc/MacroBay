import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  access: undefined as undefined | {
    store: {
      latest: (seriesId: string) => Readonly<{ atMs: number; value: number }> | undefined
      series: (seriesId: string, fromMs: number, toMs: number) => readonly Readonly<{ atMs: number; value: number }>[]
    }
  }
}))

vi.mock('@capabilities/market-watch', () => ({
  marketWatchMacroMarket: () => hoisted.access
}))

import { queryDxyHistory } from './dxyHistory'

const DAY = 24 * 60 * 60 * 1_000
const nowMs = Date.parse('2026-12-24T03:00:00.000Z')

function fakeStore(realLatestMs: number | undefined, syntheticLatestMs: number | undefined, points: readonly Readonly<{ atMs: number; value: number }>[]) {
  return {
    latest: (seriesId: string) => {
      if (seriesId === 'dxy-real' && realLatestMs !== undefined) return { atMs: realLatestMs, value: 100 }
      if (seriesId === 'dxy-synthetic' && syntheticLatestMs !== undefined) return { atMs: syntheticLatestMs, value: 106 }
      return undefined
    },
    series: (_seriesId: string, fromMs: number, toMs: number) => points.filter((point) => point.atMs >= fromMs && point.atMs <= toMs)
  }
}

beforeEach(() => { hoisted.access = undefined })

describe('DXY 走势历史读口', () => {
  it('未接线回 unavailable(not-wired)，不与 empty 合并', () => {
    expect(queryDxyHistory()).toEqual({ state: 'unavailable', reason: 'not-wired' })
  })

  it('真实源早于合成源时选 dxy-synthetic 并标 synthetic，点按时间升序转 ISO', () => {
    const oldReal = nowMs - 20 * DAY
    hoisted.access = { store: fakeStore(oldReal, nowMs, [
      { atMs: nowMs - 2 * DAY, value: 105.2 },
      { atMs: nowMs - DAY, value: 106.1 }
    ]) }
    const view = queryDxyHistory({ asOf: new Date(nowMs).toISOString(), days: 7 })
    expect(view.state).toBe('available')
    if (view.state === 'available') {
      expect(view.seriesId).toBe('dxy-synthetic')
      expect(view.synthetic).toBe(true)
      expect(view.points).toEqual([
        { at: new Date(nowMs - 2 * DAY).toISOString(), value: 105.2 },
        { at: new Date(nowMs - DAY).toISOString(), value: 106.1 }
      ])
    }
  })

  it('真实源不旧于合成源时取 dxy-real；窗口内无点回 empty；非法 days/asOf 具名失败', () => {
    hoisted.access = { store: fakeStore(nowMs - 60_000, nowMs - 5 * 60_000, [
      { atMs: nowMs - 5 * 60_000, value: 100.4 }
    ]) }
    const real = queryDxyHistory({ asOf: new Date(nowMs).toISOString(), days: 1 })
    expect(real).toMatchObject({ state: 'available', seriesId: 'dxy-real', synthetic: false })
    hoisted.access = { store: fakeStore(undefined, nowMs, []) }
    expect(queryDxyHistory({ asOf: new Date(nowMs).toISOString(), days: 7 })).toEqual({ state: 'empty' })
    expect(queryDxyHistory({ days: 0 })).toEqual({ state: 'unavailable', reason: 'invalid-days' })
    expect(queryDxyHistory({ days: 31 })).toEqual({ state: 'unavailable', reason: 'invalid-days' })
    expect(queryDxyHistory({ asOf: 'bad' })).toEqual({ state: 'unavailable', reason: 'invalid-as-of' })
  })
})
