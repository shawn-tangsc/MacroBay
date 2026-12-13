import {
  macroMarketDailySeriesIds,
  macroMarketDailySeriesUnits,
  macroMarketRatesSeriesIds,
  macroMarketTreasurySeriesIds,
  macroMarketTreasurySeriesUnits
} from '../macro-market/macroMarketSeries'
import type { MacroMarketStore } from '../macro-market/macroMarketStore'

/**
 * **日频读数的只读查询口**（用户 2026-12-12 批准的三条领先读数）：按序列取最近 N 个读数。
 *
 * 为什么要有它：未羊与寅虎要用信用利差 / 波动率 / 日元 / 逆回购这几条，如果各自去读
 * `macro_market_points`，每一条线就各有一份「最近 N 条」的端点算法与缺值规则；换序列名时
 * 还要挨个改。这里收成一处：序列名、单位、「没有」与「读不到」的区分都在这一处回答。
 * 财政部每日报表的 `tga`（TGA 收盘余额）也走这个口，不另开一套。
 *
 * 三条边界：
 * 1. **缺值就是没有行**：FRED 给 `.` 的那天不落库（见 `fredRatesHistory`），所以「最近 N 条」
 *    可能跨过周末与假期——那是源的事实，不补 0、不插值，`readings` 只给真实观测。
 * 2. **没有 ≠ 读不到**：序列认识但没有行 → `no-readings`（空态）；库读失败 → `read-failed`
 *    （错误态）。两者不许合并成一个空数组。
 * 3. **不认识的序列名直接拒绝**：`unknown-series` 是调用方写错，不是「暂时没有」。
 */
export type MacroSeriesReading = Readonly<{
  /** 观测日（UTC 日粒度，日频收盘）。 */
  date: string
  atMs: number
  value: number
  /** 这条读数何时被采到：回填与新鲜抓取靠它区分。 */
  observedAt: string
}>

export type MacroSeriesReadingsResult =
  | Readonly<{
    state: 'available'
    series: string
    unit?: string
    /** 新的在前。 */
    readings: readonly MacroSeriesReading[]
  }>
  | Readonly<{ state: 'unavailable'; series: string; reasonCode: 'unknown-series' | 'no-readings' | 'read-failed' | 'invalid-input' }>

export type MacroSeriesReadingsQuery = Readonly<{
  recent: (input: unknown) => MacroSeriesReadingsResult
}>

const knownSeries: ReadonlySet<string> = new Set([
  ...macroMarketRatesSeriesIds,
  ...macroMarketDailySeriesIds,
  ...macroMarketTreasurySeriesIds
])

const seriesUnits: Readonly<Record<string, string>> = Object.freeze({
  ...macroMarketDailySeriesUnits,
  ...macroMarketTreasurySeriesUnits
})

export const macroSeriesReadingsPolicy = Object.freeze({
  /** 一次最多取多少条：日频一年约 250 条，一年半足够所有「最近几天/几周」的问法。 */
  maximumLimit: 400,
  defaultLimit: 30
} as const)

export function createMacroSeriesReadingsQuery(deps: Readonly<{ store: Pick<MacroMarketStore, 'recent'> }>): MacroSeriesReadingsQuery {
  return Object.freeze({
    recent(input) {
      const parsed = asInput(input)
      if (parsed === undefined) return { state: 'unavailable', series: '', reasonCode: 'invalid-input' }
      const { series, limit } = parsed
      if (!knownSeries.has(series)) return { state: 'unavailable', series, reasonCode: 'unknown-series' }
      let rows: ReturnType<MacroMarketStore['recent']>
      try {
        rows = deps.store.recent(series, limit)
      } catch {
        return { state: 'unavailable', series, reasonCode: 'read-failed' }
      }
      if (rows.length === 0) return { state: 'unavailable', series, reasonCode: 'no-readings' }
      const unit = seriesUnits[series]
      return {
        state: 'available',
        series,
        ...(unit === undefined ? {} : { unit }),
        readings: rows.map((row) => ({
          date: new Date(row.atMs).toISOString().slice(0, 10),
          atMs: row.atMs,
          value: row.value,
          observedAt: new Date(row.observedAtMs).toISOString()
        }))
      }
    }
  })
}

function asInput(value: unknown): Readonly<{ series: string; limit: number }> | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as { series?: unknown; limit?: unknown }
  if (typeof record.series !== 'string' || record.series.trim() === '') return undefined
  if (record.limit === undefined) {
    return { series: record.series.trim(), limit: macroSeriesReadingsPolicy.defaultLimit }
  }
  if (!Number.isSafeInteger(record.limit)) return undefined
  const limit = Number(record.limit)
  if (limit < 1 || limit > macroSeriesReadingsPolicy.maximumLimit) return undefined
  return { series: record.series.trim(), limit }
}
