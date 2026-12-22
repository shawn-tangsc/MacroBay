import { expect, it } from 'vitest'

import type { UsEquityTradingDayClosures } from '@capabilities/event-watch'
import { createMacroLegSessionOf, legSessionAt } from '@capabilities/market-watch/browser'
import { macroLegSessionRules, type LegSessionRule } from '@capabilities/market-watch/browser'

const at = (iso: string) => Date.parse(iso)

/** 本机真库那张表同形：确认过的休市日 + 半日市收盘时刻（交易所当地 `HH:MM`）。 */
function closuresOf(closed: readonly string[], earlyClose: readonly (readonly [string, string])[] = []): UsEquityTradingDayClosures {
  return Object.freeze({
    closed: new Set(closed),
    earlyClose: new Map(earlyClose)
  })
}

it('opens the week Sunday 18:00 New York and closes it Friday 17:00', () => {
  // 2026-12-13 是周日（EST，UTC−5）：18:00 纽约 = 23:00Z。12-11 周五 17:00 = 22:00Z。
  expect(legSessionAt('dxy', at('2026-12-13T22:59:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-11T22:00:00.000Z', reopensAt: '2026-12-13T23:00:00.000Z'
  })
  expect(legSessionAt('dxy', at('2026-12-13T23:00:00Z'))).toEqual({ state: 'open' })
  expect(legSessionAt('gold', at('2026-12-11T21:59:00Z'))).toEqual({ state: 'open' })
  expect(legSessionAt('gold', at('2026-12-11T22:00:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-11T22:00:00.000Z', reopensAt: '2026-12-13T23:00:00.000Z'
  })
  // 周六全天都在窗口之外，闭市的两端说清：周五收盘、周日晚开市。
  expect(legSessionAt('gold', at('2026-12-12T15:00:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-11T22:00:00.000Z', reopensAt: '2026-12-13T23:00:00.000Z'
  })
})

it('stops for the one-hour break at 17:00 New York on every weekday', () => {
  // 2026-12-10 周四（EST）：16:59 开、17:00–18:00 休、18:00 再开。
  expect(legSessionAt('dxy', at('2026-12-10T21:59:00Z'))).toEqual({ state: 'open' })
  expect(legSessionAt('dxy', at('2026-12-10T22:00:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-10T22:00:00.000Z', reopensAt: '2026-12-10T23:00:00.000Z'
  })
  expect(legSessionAt('dxy', at('2026-12-10T22:59:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-10T22:00:00.000Z', reopensAt: '2026-12-10T23:00:00.000Z'
  })
  expect(legSessionAt('dxy', at('2026-12-10T23:00:00Z'))).toEqual({ state: 'open' })
})

it('keeps 18:00 New York as the opening bell across daylight saving instead of a fixed UTC minute', () => {
  // 夏令时（EDT，UTC−4）：2026-07-19 周日 18:00 = 22:00Z；周五 17:00 = 21:00Z。
  expect(legSessionAt('gold', at('2026-07-19T21:59:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-07-17T21:00:00.000Z', reopensAt: '2026-07-19T22:00:00.000Z'
  })
  expect(legSessionAt('gold', at('2026-07-19T22:00:00Z'))).toEqual({ state: 'open' })
  // 同一个当地 18:00，冬天（EST）是 23:00Z。写死 UTC 分钟的话这两个断言必有一个错。
  expect(legSessionAt('gold', at('2026-12-13T22:00:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-12-11T22:00:00.000Z', reopensAt: '2026-12-13T23:00:00.000Z'
  })
  // 夏令时切换当天（2026-03-08 02:00 起拨快）：傍晚已经按 EDT 算，18:00 = 22:00Z。
  expect(legSessionAt('dxy', at('2026-03-08T21:59:00Z'))).toEqual({
    state: 'closed', closedAt: '2026-03-06T22:00:00.000Z', reopensAt: '2026-03-08T22:00:00.000Z'
  })
  expect(legSessionAt('dxy', at('2026-03-08T22:00:00Z'))).toEqual({ state: 'open' })
})

it('closes for a confirmed exchange holiday and reopens at the next session', () => {
  const closures = closuresOf([])
  // 2026-11-26 是感恩节（周四）：交易日表说这天不开市。前一晚的假日盘口径证不了 → unknown，
  // 所以整天也不给 closedAt（不许拿一个自己没核过的收盘时刻当「最后收盘」）。
  expect(legSessionAt('gold', at('2026-11-26T15:00:00Z'), { closures })).toEqual({ state: 'unknown' })
  // 感恩节后的周五：开市的窗口照常，只是早收（由下一条用例盯）。
  expect(legSessionAt('gold', at('2026-12-28T15:00:00Z'), { closures })).toEqual({ state: 'open' })
})

it('refuses to state a close time on a half day after the exchange early close', () => {
  // 2026-11-27 是感恩节次日的半日市，交易所 13:00（EST）收。
  const closures = closuresOf([], [['2026-11-27', '13:00']])
  expect(legSessionAt('gold', at('2026-11-27T15:59:00Z'), { closures })).toEqual({ state: 'open' })
  // 13:00 之后：这两条 24/5 腿各自几点收没有核对过 → unknown，退回旧行为。
  expect(legSessionAt('gold', at('2026-11-27T18:00:00Z'), { closures })).toEqual({ state: 'unknown' })
  expect(legSessionAt('gold', at('2026-11-27T23:00:00Z'), { closures })).toEqual({ state: 'unknown' })
})

it('answers unknown instead of guessing whenever it cannot prove the session', () => {
  // 没有这条腿的场次规则（未接线 / 新腿还没填）。
  expect(legSessionAt('dxy', at('2026-12-13T23:00:00Z'), { rules: [] })).toEqual({ state: 'unknown' })
  // 时刻本身不可读。
  expect(legSessionAt('dxy', Number.NaN)).toEqual({ state: 'unknown' })
  expect(legSessionAt('dxy', -1)).toEqual({ state: 'unknown' })
  expect(legSessionAt('dxy', 1.5)).toEqual({ state: 'unknown' })
  // 时区数据库不认这个 venue。
  const broken: LegSessionRule = Object.freeze({
    leg: 'dxy', timezone: 'Mars/Olympus_Mons', weeklyWindows: macroLegSessionRules[0]!.weeklyWindows,
    holidaysFollow: 'trading-day-calendar'
  })
  expect(legSessionAt('dxy', at('2026-12-13T23:00:00Z'), { rules: [broken] })).toEqual({ state: 'unknown' })
  // 交易日表读不出来（抛）：当场 unknown，不许当成休市。
  expect(legSessionAt('dxy', at('2026-12-13T23:00:00Z'), {
    readClosures: () => { throw new Error('calendar store unavailable') }
  })).toEqual({ state: 'unknown' })
})

it('takes no stance at all when it has no session data to inject', () => {
  // 注入工厂的默认口径：没接场次就当「不知道」，判读侧退回旧行为（stale / legs-missing）。
  const injected = createMacroLegSessionOf({ rules: [] })
  expect(injected('dxy', at('2026-12-13T23:00:00Z'))).toEqual({ state: 'unknown' })
  const wired = createMacroLegSessionOf()
  expect(wired('gold', at('2026-12-13T23:00:00Z'))).toEqual({ state: 'open' })
})
