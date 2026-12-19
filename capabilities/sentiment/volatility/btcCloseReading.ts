/**
 * BTC 收盘的**只读**读取（用户 2026-12-13：卡底那句要能看到「跌了多少」）。
 *
 * 只做三件事：取窗口首日与末日那两根日收盘、算涨跌幅、两态分开。
 * - **仅卡片只读，不进分析快照**：`crossAssetObservationContracts` 里「30d 不准入」说的是分析准入，
 *   这里不动那条，也不写回任何存储。
 * - 取的是**那一天最后一根已收盘的 5m bar 的收盘价**（与 `queryAt` 同源），不是今天的最新价：
 *   图例写「截至 12-10」，价格就必须是 12-10 那根。
 * - **收盘只在当天走完（UTC 24 小时）之后才算**：那一天的收盘由注入的读函数给（bootstrap 里接
 *   `closeAtUtcDay`），`asOfMs` 每次查询传进来——装配时固化就等于把启动时刻写死。
 * - 缺/读不到 → `empty` / `unavailable`，卡底那句整句不画；不写 0、不拿别的窗口顶替。
 */

import { utcDayStartMs } from '@platform/time/utcDay'

import type { BtcWindowReturn } from '../contracts/sentimentOptionsContracts'

export type BtcDayClose = Readonly<{ value: number; observedAt: string }>

export function readBtcWindowReturn(input: Readonly<{
  fromDay: string
  toDay: string
  asOfMs: number
  readDayClose: (day: string, asOfMs: number) => BtcDayClose | undefined
}>): BtcWindowReturn {
  if (input.fromDay === input.toDay) return Object.freeze({ state: 'empty' })
  // 日界只有一处（`utcDayStartMs`）：这两天里任意一天还没走完（或日标签不合法），就没有收盘。
  for (const day of [input.fromDay, input.toDay]) {
    const dayStart = utcDayStartMs(day)
    if (dayStart === undefined || !Number.isFinite(input.asOfMs) || input.asOfMs < dayStart + 86_400_000) {
      return Object.freeze({ state: 'empty' })
    }
  }
  let from: BtcDayClose | undefined
  let to: BtcDayClose | undefined
  try {
    from = input.readDayClose(input.fromDay, input.asOfMs)
    to = input.readDayClose(input.toDay, input.asOfMs)
  } catch {
    return Object.freeze({ state: 'unavailable', failureCode: 'btc-price-query-unavailable' })
  }
  if (from === undefined || to === undefined) return Object.freeze({ state: 'empty' })
  if (!Number.isFinite(from.value) || !Number.isFinite(to.value) || from.value <= 0) {
    return Object.freeze({ state: 'unavailable', failureCode: 'btc-price-query-unavailable' })
  }
  return Object.freeze({
    state: 'available',
    from: Object.freeze({ value: from.value, observedAt: from.observedAt, day: input.fromDay }),
    to: Object.freeze({ value: to.value, observedAt: to.observedAt, day: input.toDay }),
    pct: Math.round(((to.value / from.value) - 1) * 1000) / 10,
    // 首末两天都算：11-16 → 12-10 是 25 天，不是 24（读者按天读）。
    spanDays: Math.round((Date.parse(`${input.toDay}T00:00:00.000Z`) - Date.parse(`${input.fromDay}T00:00:00.000Z`)) / 86_400_000) + 1
  })
}
