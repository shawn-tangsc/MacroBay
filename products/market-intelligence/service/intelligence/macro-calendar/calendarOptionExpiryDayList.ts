import type { DatabaseSync } from 'node:sqlite'

import { optionsExpirySnapshotPolicy } from './options-expiry/optionsExpiryAggregator'
import { readOptionsExpiryRoundRows, readOptionsExpiryRounds } from './options-expiry/optionsExpiryDaysStore'
import type { CalendarDayTypeLabel } from './calendarDayTypeBroadcast'

/**
 * 期权到期**当日列表**读口（架构师 2026-12-04 仲裁）。
 *
 * 这一路只回答一件事：**这一天在不在最近一轮采集的当日列表里**。
 * 用户 12-03 23:4x 已定：播报按当日列表走，**不看**月格那道「当月最大 / 占持仓 ≥10%」门槛；
 * 那道门槛只决定月格点不点蓝线，本文件**不 import、不重算**它——两处判据各一条、互不借用。
 *
 * 「这一轮」的口径（架构师原文，照抄不再自定）：
 * - 取该源**最近一次采集轮次**：`observedAt = max(observed_at)`（`source_provider_id` 固定），**不分日期桶**；
 * - 完整性：该轮存在，且 `readOptionsExpiryRoundRows` 条数 = `scope_row_count`；
 * - 该轮距今超过 24 小时未更新 → 同样记 `unavailable`；
 * - **不完整 / 读不到一律 `unavailable`，绝不当成「不过线」或「这天没有到期」。**
 * - 同一天多次采集：后一次天然覆盖前一次，旧轮不参与——不需要第二张表或另一个时钟。
 */
export const calendarOptionExpiryDayListPolicy = Object.freeze({
  sourceProviderId: optionsExpirySnapshotPolicy.sourceId,
  /** 一轮超过这个时长没更新就不再代表「现在」：记读不到，不拿旧轮当今天的列表。 */
  maximumRoundAgeMs: 24 * 60 * 60 * 1_000
})

export type CalendarOptionExpiryDayVerdict =
  | Readonly<{ state: 'listed'; label: CalendarDayTypeLabel }>
  | Readonly<{ state: 'not-listed' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

const LISTED_LABEL: CalendarDayTypeLabel = Object.freeze({ 'zh-CN': '期权到期', 'en-US': 'Options expiry' })

/** 最近一轮 `observedAt`：只按 `source_provider_id` 取最大，不分日期桶。 */
export function latestOptionsExpiryRoundAt(
  database: DatabaseSync,
  sourceProviderId: string = calendarOptionExpiryDayListPolicy.sourceProviderId
): string | undefined {
  try {
    const row = database.prepare(`select max(observed_at) as at from mi_options_expiry_rounds
      where source_provider_id = ?`).get(sourceProviderId) as { at?: string | null } | undefined
    return row?.at === null || row?.at === undefined || row.at === '' ? undefined : row.at
  } catch { return undefined }
}

export function createOptionExpiryDayListReader(input: Readonly<{
  database: DatabaseSync
  now: () => string
  sourceProviderId?: string
  maximumRoundAgeMs?: number
}>): (day: string) => CalendarOptionExpiryDayVerdict {
  const sourceProviderId = input.sourceProviderId ?? calendarOptionExpiryDayListPolicy.sourceProviderId
  const maximumRoundAgeMs = input.maximumRoundAgeMs ?? calendarOptionExpiryDayListPolicy.maximumRoundAgeMs
  return (day: string): CalendarOptionExpiryDayVerdict => {
    const observedAt = latestOptionsExpiryRoundAt(input.database, sourceProviderId)
    if (observedAt === undefined) return { state: 'unavailable', reason: 'no-round' }
    const round = readOptionsExpiryRounds(input.database, [observedAt], sourceProviderId)[0]
    if (round === undefined) return { state: 'unavailable', reason: 'no-round' }
    const rows = readOptionsExpiryRoundRows(input.database, observedAt, sourceProviderId)
    // 完整性：行数与这一轮自报的 scope 行数必须相等——半轮不能当完整轮用。
    if (rows.length !== round.scopeRowCount) return { state: 'unavailable', reason: 'round-incomplete' }
    const nowMs = Date.parse(input.now())
    const observedMs = Date.parse(observedAt)
    if (!Number.isFinite(nowMs) || !Number.isFinite(observedMs)) return { state: 'unavailable', reason: 'round-time-unreadable' }
    if (nowMs - observedMs > maximumRoundAgeMs) return { state: 'unavailable', reason: 'round-stale' }
    return rows.some((row) => row.expiryDate === day) ? { state: 'listed', label: LISTED_LABEL } : { state: 'not-listed' }
  }
}
