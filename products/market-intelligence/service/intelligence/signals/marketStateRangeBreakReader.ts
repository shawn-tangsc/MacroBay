import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import { crossAssetPolicy } from '../cross-asset/crossAssetPolicy'
import { crossAssetIndexSymbol } from '../cross-asset/crossAssetIndexSource'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { usEquityHoliday } from '../macro-calendar/tradingDayCalendar'
import {
  rangeBreakCalendarOf,
  rangeBreakLegs,
  type RangeBreakDay,
  type RangeBreakLegInput,
  type RangeBreakTickReading
} from './marketStateRangeBreak'
import { sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * 区间突破的读取口：从 5 分钟存量聚合出「过去三个完整日」的盘中高低。
 *
 * **「日」怎么切，只在这里定一次。** 数据面与判据面各自切一遍，就会在某一天上分叉，而分叉的症状
 * 是「区间看起来没问题、破位却永远不出现」——查起来极慢，所以这件事只有一处。
 *
 * 四条口径：
 *
 * 1. **一根 K 归哪一天按它的结束时刻算**：23:55–00:00 那根属于前一天。按开始时刻归，会把两天的高低
 *    算进同一天，区间变宽。
 * 2. **日历分腿**：BTC/ETH 按 UTC 日界；纳指、美元、黄金按 US 交易日，走 `macro-calendar/tradingDayCalendar.ts`
 *    那一套（与日报、与 ETF 判据同源），这里不另写休市表。周末与休市日**不是「空日」**，它们根本不是
 *    候选日——否则每周都会有一半时间判不了。
 * 3. **当日桶照样产出、但标成不完整**：判据层不用它；标出来是为了让「今天已经冲到哪儿」在读数里看得见，
 *    也让「当日不许算进区间」这条在用例里能被钉住。
 * 4. **缺口与失败分开**：某一天一根 K 都没有 → 那天的 `high`/`low` 是 `null`（缺口，不填 0、
 *    不借相邻日）；整条腿读不出来 → `unavailable: 'read-failed'`。
 *
 * 宏观两条腿（美元、黄金）这一版**给不出区间**：它们的序列每个时刻只有一个读数，没有盘中高低。
 * 拿「读数里的最高最低」当盘中高低，就是一个没人声明过的代理口径，读者会看到一个偏窄的区间、
 * 更容易假破位。所以它们如实记成 `no-intraday-high-low`，等口径定下来再接。
 */

/** 交易日腿要往前找几天：三个完整交易日最多跨两个周末加一个休市日。 */
const lookbackDays = 12

const dayMs = 24 * 60 * 60 * 1_000

/** 一根 K 属于哪一天：按它的**结束时刻**（减 1 毫秒，让收在 00:00 的那根落回前一天）。 */
function dayOfBarEnd(barEndMs: number): string {
  return new Date(barEndMs - 1).toISOString().slice(0, 10)
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * dayMs).toISOString().slice(0, 10)
}

function isUsTradingDay(day: string): boolean {
  const weekday = new Date(Date.parse(`${day}T00:00:00.000Z`)).getUTCDay()
  return weekday !== 0 && weekday !== 6 && usEquityHoliday(day) === undefined
}

/**
 * 这一拍要的日桶，从旧到新：三个完整日 + 今天（如果今天本来就是候选日）。
 *
 * 自然日：最后四个 UTC 日。交易日：从 `asOfDay` 往前数四个 US 交易日；`asOfDay` 不是交易日时
 * 就只有三个完整日、没有「今天」这个桶。
 */
function expectedDays(leg: SharpMoveLeg, asOfDay: string): readonly string[] {
  if (rangeBreakCalendarOf(leg) === 'natural-day') {
    return Object.freeze([-3, -2, -1, 0].map(offset => shiftDay(asOfDay, offset)))
  }
  // 今天是交易日：4 个（今天 + 三个完整日）。今天不是交易日：只要三个，它们全都完整——
  // 多要一个第四天，会把它当成「今天桶」标成不完整，那是错的。
  const wanted = isUsTradingDay(asOfDay) ? 4 : 3
  const days: string[] = []
  let cursor = asOfDay
  for (let scanned = 0; scanned < lookbackDays * 2 && days.length < wanted; scanned += 1) {
    if (isUsTradingDay(cursor)) days.push(cursor)
    cursor = shiftDay(cursor, -1)
  }
  return Object.freeze(days.reverse())
}

type DayAccumulator = { day: string; high: number; low: number }

function accumulate(bars: readonly ClosedBar[], days: readonly string[]): ReadonlyMap<string, DayAccumulator> {
  const byDay = new Map<string, DayAccumulator>()
  for (const bar of bars) {
    const day = dayOfBarEnd(bar.barEndMs)
    if (!days.includes(day)) continue
    const high = Number(bar.high)
    const low = Number(bar.low)
    // 坏值的那根当没有：拿它当高低会算出一个不存在的边界。
    if (!Number.isFinite(high) || !Number.isFinite(low)) continue
    const existing = byDay.get(day)
    if (existing === undefined) byDay.set(day, { day, high, low })
    else byDay.set(day, { day, high: Math.max(existing.high, high), low: Math.min(existing.low, low) })
  }
  return byDay
}

export type RangeBreakTickReaderDeps = Readonly<{
  /** 跨资产存量（`crossAssetStore.queryAt`）：一次读回整个回看跨度。 */
  readStore: (input: Readonly<{ symbol: string; fromMs: number; toMs: number; asOfMs: number }>) => readonly ClosedBar[]
  /** 纳指这一拍走哪条腿（`indexSource`），从面板快照里读出来。 */
  readIndexSource: (input: Readonly<{ asOf: string }>) => Promise<SharpMoveIndexSource> | SharpMoveIndexSource
  /**
   * **上一拍每条腿是否仍在区间外**（2026-12-10 状态机）。可选：没装就是「没有上一拍信息」，
   * 判据按「见到即新」处理——老装配与回放脚本行为不变。
   *
   * 这一份必须**持久**（wiring 落在 `cross_asset_meta`）：只放内存的话，重启后第一拍会把
   * 「一直在外面」误判成新突破，又报一次。
   */
  readPreviousPassed?: (input: Readonly<{
    tickBucketStart: string
    previousTickBucketStart: string
  }>) => Readonly<Partial<Record<SharpMoveLeg, boolean>>> | Promise<Readonly<Partial<Record<SharpMoveLeg, boolean>>>>
}>

function emptyReading(tickBucketStart: string, previousTickBucketStart: string | null, indexSource: SharpMoveIndexSource): RangeBreakTickReading {
  return { tickBucketStart, previousTickBucketStart, indexSource, legs: {} }
}

export function createRangeBreakTickReader(
  deps: RangeBreakTickReaderDeps
): (input: Readonly<{ asOf: string }>) => Promise<RangeBreakTickReading> {
  return async ({ asOf }) => {
    const indexSource = await deps.readIndexSource({ asOf })
    const asOfMs = Date.parse(asOf)
    if (!Number.isFinite(asOfMs)) {
      // 时刻读不出来就没有一个能去重、能放置的拍：交给判据层按「窗口不连续」处置。
      return emptyReading(asOf, null, indexSource)
    }
    const tickBucketMs = Math.floor(asOfMs / analysisSchedulePolicy.tickIntervalMs) * analysisSchedulePolicy.tickIntervalMs
    const tickBucketStart = new Date(tickBucketMs).toISOString()
    const previousTickBucketStart = new Date(tickBucketMs - analysisSchedulePolicy.tickIntervalMs).toISOString()
    // 拍所在的 UTC 日：判断「今天」用的是这个日子本身，不是「拍减一毫秒」——正好落在 00:00 的拍
    // 不属于前一天。`−1` 那个技巧只用于把一根 K 归到它收盘的那一天。
    const asOfDay = new Date(tickBucketMs).toISOString().slice(0, 10)

    const legs: Partial<Record<SharpMoveLeg, RangeBreakLegInput>> = {}
    for (const leg of rangeBreakLegs) {
      // 宏观两条腿的源只有单点读数：给不出盘中高低，如实说，不编。
      if (leg === 'dxy' || leg === 'gold') {
        legs[leg] = Object.freeze({ close: null, days: Object.freeze([]), unavailable: 'no-intraday-high-low' as const })
        continue
      }
      const symbol = leg === 'index' ? crossAssetIndexSymbol(indexSource) : crossAssetPolicy.assets[leg]
      if (symbol === undefined) {
        legs[leg] = Object.freeze({ close: null, days: Object.freeze([]), unavailable: 'read-failed' as const })
        continue
      }
      const days = expectedDays(leg, asOfDay)
      try {
        const bars = deps.readStore({
          symbol,
          fromMs: Date.parse(`${days[0]}T00:00:00.000Z`),
          toMs: asOfMs,
          asOfMs
        })
        const byDay = accumulate(bars, days)
        const dayBuckets: RangeBreakDay[] = days.map(day => {
          const found = byDay.get(day)
          return Object.freeze({
            day,
            high: found?.high ?? null,
            low: found?.low ?? null,
            // 今天这一桶还在走：判据层不许用它。
            complete: day !== asOfDay
          })
        })
        const tickBar = bars.find(bar => bar.barEndMs === tickBucketMs)
        const close = tickBar === undefined ? null : Number(tickBar.close)
        legs[leg] = Object.freeze({
          close: close !== null && Number.isFinite(close) ? close : null,
          days: Object.freeze(dayBuckets)
        })
      } catch {
        legs[leg] = Object.freeze({ close: null, days: Object.freeze([]), unavailable: 'read-failed' as const })
      }
    }
    void sharpMoveTickBucketStart
    const previousPassed = deps.readPreviousPassed === undefined
      ? undefined
      : await deps.readPreviousPassed({ tickBucketStart, previousTickBucketStart })
    return {
      tickBucketStart, previousTickBucketStart, indexSource, legs: Object.freeze(legs),
      ...(previousPassed === undefined ? {} : { previousPassed })
    }
  }
}
