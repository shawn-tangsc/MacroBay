import { describe, expect, it } from 'vitest'

import { closeAtUtcDay, closesBetweenUtcDays, utcDayStartMs, UTC_DAY_CLOSE_MAX_SPAN_MS } from '@capabilities/market-watch'

/**
 * 「某一天的收盘」（用户 2026-12-13）：日界与折叠规则只这一处。
 *
 * 三条要钉：① UTC 日界取「收线不晚于次日零点」的最后一根（5m 下是 23:55，不是最近点）；
 * ② 8 天以外只有小时线，`resolution` 如实标 `1h`、`observedAt` 写真实的收线时刻（23:05）；
 * ③ 该日没有读数就是 `undefined`，不拿最近一根顶替。
 */
const HOUR = 3_600_000
const DAY = 86_400_000
const ASOF = Date.parse('2026-12-13T04:00:00.000Z')

function storeOf(bars: ReadonlyArray<{ open: number; close: string }>) {
  return {
    queryAt: (input: { fromMs: number; toMs: number }) => bars
      .filter(bar => bar.open >= input.fromMs && bar.open < input.toMs)
      .map(bar => ({ barOpenMs: bar.open, barEndMs: bar.open + 300_000, close: bar.close }))
  }
}

describe('UTC 日收盘', () => {
  it('热层内：取该日最后一根 5m（23:55 收于次日 00:00Z），不是最近点', () => {
    const day = '2026-12-10'
    const start = Date.parse(`${day}T00:00:00.000Z`)
    const bars = [
      { open: start + 23 * HOUR + 50 * 60_000, close: '46900.0' },
      { open: start + 23 * HOUR + 55 * 60_000, close: '46903.5' },
      // 次日 00:00 那根不收于本日，不许算进来
      { open: start + DAY, close: '47000.0' }
    ]
    const close = closeAtUtcDay(storeOf(bars), { symbol: 'BTCUSDT', day, asOfMs: ASOF })
    expect(close).toMatchObject({ value: 46903.5, day, resolution: '5m' })
    expect(close?.observedAt).toBe('2026-12-11T00:00:00.000Z')
  })

  it('8 天以外：只有整点小时线，粒度标 1h、收线时刻如实写', () => {
    const day = '2026-11-13'
    const start = Date.parse(`${day}T00:00:00.000Z`)
    const close = closeAtUtcDay(storeOf([{ open: start + 23 * HOUR, close: '67987.3' }]), { symbol: 'BTCUSDT', day, asOfMs: ASOF })
    expect(close).toMatchObject({ value: 67987.3, resolution: '1h', barOpenAt: '2026-11-13T23:00:00.000Z' })
    expect(close?.observedAt).toBe('2026-11-13T23:05:00.000Z')
  })

  it('该日没有读数：undefined（不拿最近一根顶替、不写 0）', () => {
    expect(closeAtUtcDay(storeOf([]), { symbol: 'BTCUSDT', day: '2026-12-10', asOfMs: ASOF })).toBeUndefined()
  })

  it('首尾两天：任一端读不到就不给那一端', () => {
    const start = Date.parse('2026-12-10T00:00:00.000Z')
    const out = closesBetweenUtcDays(storeOf([{ open: start + 23 * HOUR + 55 * 60_000, close: '46903.5' }]), {
      symbol: 'BTCUSDT', fromDay: '2026-11-13', toDay: '2026-12-10', asOfMs: ASOF
    })
    expect(out.to?.value).toBe(46903.5)
    expect(out.from).toBeUndefined()
  })

  it('日界解析：只认 `YYYY-MM-DD` 且真能落到那一天', () => {
    expect(utcDayStartMs('2026-12-10')).toBe(Date.parse('2026-12-10T00:00:00.000Z'))
    expect(utcDayStartMs('2026-13-01')).toBeUndefined()
    expect(utcDayStartMs('2026-12-10T00:00:00Z')).toBeUndefined()
  })

  it('读取跨度上限＝7.02 天（一次 queryAt 的上界，超了要切片）', () => {
    expect(UTC_DAY_CLOSE_MAX_SPAN_MS).toBe(2017 * 300_000)
  })
})
