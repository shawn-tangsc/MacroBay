/**
 * 资金面卡「外部资金条件」那一块的**公共读口契约**（用户 2026-12-13 选中方案 C）。
 *
 * 读者在卡上看到的四条读数（HY/IG 信用利差、隔夜逆回购、美元兑日元）来自 FRED 日频收盘。
 * 这个契约只做三件事：**认输入**、**定结果的三态**、**把「没有」与「读不到」分开**——
 * `no-readings` 是序列认识但一条都没有（未接入也算这一档的一半：调用方按 `unknown-series` 报），
 * `read-failed` 是库读失败。两者不许合并成一个空数组（基础规范第 2 条）。
 *
 * 读数只带**数据日**（`YYYY-MM-DD`，UTC 日粒度）与值：抓取时刻不进入渲染层，
 * 免得有人拿抓取时刻顶「截至哪天」。
 */
export const macroSeriesReadingsPublicPolicy = Object.freeze({
  method: 'intelligence.queryMacroSeriesReadings',
  /** 一次最多取多少条：90 天窗口 + 余量。 */
  maximumLimit: 400,
  defaultLimit: 90
} as const)

export type MacroSeriesReadingDto = Readonly<{
  /** 数据日（UTC 日粒度，日频收盘）。 */
  date: string
  value: number
}>

export type MacroSeriesReadingsUnavailableReason =
  | 'unknown-series'
  | 'no-readings'
  | 'read-failed'
  | 'invalid-input'

export type MacroSeriesReadingsResultDto =
  | Readonly<{ state: 'available'; series: string; readings: readonly MacroSeriesReadingDto[] }>
  | Readonly<{ state: 'unavailable'; series: string; reasonCode: MacroSeriesReadingsUnavailableReason }>

export type MacroSeriesReadingsInput = Readonly<{ series: string; limit?: number }>

const dayPattern = /^\d{4}-\d{2}-\d{2}$/

/** 只接受 `{ series, limit? }` 这一种形状：多一个键就拒，免得调用方把 asOf 混进来。 */
export function isMacroSeriesReadingsInput(value: unknown): value is MacroSeriesReadingsInput {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.length !== 1 && keys.length !== 2) return false
  const wrong = keys.filter((key) => key !== 'series' && key !== 'limit')
  if (wrong.length > 0) return false
  if (typeof record.series !== 'string' || record.series.trim() === '') return false
  if (record.limit === undefined) return true
  return Number.isSafeInteger(record.limit) && (record.limit as number) >= 1 && (record.limit as number) <= macroSeriesReadingsPublicPolicy.maximumLimit
}

/** 数据日必须是合法 `YYYY-MM-DD`：渲染层按它写「截至 X」，格式坏掉就不能上屏。 */
export function isMacroSeriesReadingDto(value: unknown): value is MacroSeriesReadingDto {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.date === 'string' && dayPattern.test(record.date) && typeof record.value === 'number' && Number.isFinite(record.value)
}
