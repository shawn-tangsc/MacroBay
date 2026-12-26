/**
 * DVOL 的**只读**读取口（Chief 2026-12-13）。形态照 VIX 那条（`vixReading.ts`）：
 * 四态、0 不当空、读不到与没有分开，一条读数一个指数（BTC / ETH 各一条，不合并）。
 *
 * DVOL 是 Deribit 的加密波动率指数（`btcdvol_usdc` / `ethdvol_usdc`），与 VIX 不是一把尺子：
 * 这里只给读数与它的采集时刻，**不给方向**，也不判断高低。
 */

export type DvolIndex = 'BTC' | 'ETH'

/** 库侧的一行：采集时刻（ISO）与读数。 */
export type DvolStoredPoint = Readonly<{ observedAt: string; value: number }>

export type DvolReadResult =
  | Readonly<{ state: 'available'; index: DvolIndex; value: number; observedAt: string; unit: 'index' }>
  /** 这个指数还没有落过任何一行。 */
  | Readonly<{ state: 'empty' }>
  /** 读库失败，或那一行不是可用读数。 */
  | Readonly<{ state: 'unavailable'; failureCode: 'read-failed' | 'reading-invalid' }>

/**
 * 读一条 DVOL。**只读**：调用方注入 `readLatest`（存储的 `readLatest(index)`），
 * 本函数不认源、不补值，也不把实时值当收盘。
 */
export function readDvol(input: Readonly<{
  index: DvolIndex
  readLatest: (index: DvolIndex) => DvolStoredPoint | undefined
}>): DvolReadResult {
  let point: DvolStoredPoint | undefined
  try {
    point = input.readLatest(input.index)
  } catch {
    return Object.freeze({ state: 'unavailable', failureCode: 'read-failed' })
  }
  if (point === undefined) return Object.freeze({ state: 'empty' })
  if (typeof point.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(point.observedAt)) {
    return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  }
  if (!Number.isFinite(point.value) || point.value <= 0) {
    return Object.freeze({ state: 'unavailable', failureCode: 'reading-invalid' })
  }
  return Object.freeze({
    state: 'available', index: input.index, value: point.value, observedAt: point.observedAt, unit: 'index'
  })
}

/**
 * 一段 DVOL 日序列（B16）：库里每指数每天 1 点、留 400 天；这里只读现成的点。
 *
 * - 新的在前（与恐惧贪婪 / VIX / 偏斜卡同一顺序），一天一个点，缺的日子不补、不沿用前一天；
 * - `days` 只截最近多少个有记录的日子，不承诺日历上连续；
 * - `asOf` 只取该时刻之前已采集的点（发布时冻结用）；
 * - 读库失败、行不合法、入参不合法各有具名原因，不与「确实没有」混在一起。
 */
export type DvolSeriesPoint = Readonly<{ day: string; observedAt: string; value: number }>

export type DvolSeriesQueryInput = Readonly<{
  index: DvolIndex
  /** 取最近多少个有记录的日子（正整数）；历史不够就返回已有的那些。 */
  days: number
  /** 可选截止时刻（ISO）：晚于它采集的点不返回。 */
  asOf?: string
}>

export type DvolSeriesResult =
  | Readonly<{ state: 'available'; index: DvolIndex; points: readonly DvolSeriesPoint[] }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'not-connected' }>
  | Readonly<{
    state: 'unavailable'
    failureCode: 'read-failed' | 'dvol-reading-invalid' | 'invalid-input'
  }>

const DVOL_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function readDvolSeries(input: Readonly<{
  index: DvolIndex
  days: number
  asOf?: string
  readSeries: (index: DvolIndex) => readonly DvolSeriesPoint[]
}>): DvolSeriesResult {
  if (!Number.isInteger(input.days) || input.days < 1) {
    return Object.freeze({ state: 'unavailable', failureCode: 'invalid-input' })
  }
  const asOfMs = input.asOf === undefined ? undefined : Date.parse(input.asOf)
  if (input.asOf !== undefined && !Number.isFinite(asOfMs)) {
    return Object.freeze({ state: 'unavailable', failureCode: 'invalid-input' })
  }
  let rows: readonly DvolSeriesPoint[]
  try {
    rows = input.readSeries(input.index)
  } catch {
    return Object.freeze({ state: 'unavailable', failureCode: 'read-failed' })
  }
  if (rows.length === 0) return Object.freeze({ state: 'empty' })
  const byDay = new Map<string, DvolSeriesPoint>()
  for (const row of rows) {
    if (typeof row.day !== 'string' || !DVOL_DAY_PATTERN.test(row.day)) {
      return Object.freeze({ state: 'unavailable', failureCode: 'dvol-reading-invalid' })
    }
    const observedMs = Date.parse(row.observedAt)
    if (typeof row.observedAt !== 'string' || !Number.isFinite(observedMs)) {
      return Object.freeze({ state: 'unavailable', failureCode: 'dvol-reading-invalid' })
    }
    if (!Number.isFinite(row.value) || row.value <= 0) {
      return Object.freeze({ state: 'unavailable', failureCode: 'dvol-reading-invalid' })
    }
    if (asOfMs !== undefined && observedMs > asOfMs) continue
    const existing = byDay.get(row.day)
    if (existing === undefined || row.observedAt > existing.observedAt) {
      byDay.set(row.day, Object.freeze({ day: row.day, observedAt: row.observedAt, value: row.value }))
    }
  }
  const points = [...byDay.values()]
    .sort((left, right) => (left.day < right.day ? 1 : left.day > right.day ? -1 : 0))
    .slice(0, input.days)
  if (points.length === 0) return Object.freeze({ state: 'empty' })
  return Object.freeze({ state: 'available', index: input.index, points: Object.freeze(points) })
}
