import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy, recordCalendarUnmapped } from './marketCalendarStandardTable'

/**
 * **存量同码同期的重复行收口**（2026-12-10 真库 CPI 两对；Chief：「先停靠、验过再删」）。
 *
 * 为什么需要它：闸门（`marketCalendarStandardDualWrite` 的 duplicate 分支）只管**新插进来的**那一笔。
 * 12-09 之前插进去的两行，之后每次回填都按各自 `source_event_id` 找到自己那一行（`existing` 命中），
 * 于是闸门整段跳过——旧重复会**永远留着**，还会因为「值一直一致」看起来像正常数据。
 *
 * 四条纪律：
 * 1. **只收明确的重复**：组内每一行的三个测度（actual/previous/consensus）与保留行**逐一相等**
 *    （缺值对缺值也算相等）；任何一个测度不同就是终值/修订，不动它。
 * 2. **保留最早那一行**：`first_scheduled_date` 最小的那条（原排期）——共识、提醒、播报都锚在它上面。
 * 3. **先停靠再删**：被删的那一行按 `reason=duplicate` 落进未映射（`duplicateOf` 指向保留行），
 *    停靠写不进去就**不删**（删了就查不到了）。
 * 4. **幂等、可干跑**：`dryRun` 只出报告不落库；再跑一次没有可收的组就是 0。
 */
export type DuplicateHealingEntry = Readonly<{
  countryCode: string
  metricKey: string
  periodKey: string
  /** 保留的那一行（首发布日）。 */
  kept: string
  /** 被停靠/删除的那一行（首发布日）。 */
  removed: string
  sourceEventId: string
}>

export type DuplicateHealingReport = Readonly<{
  /** 看过多少个身份组。 */
  examined: number
  entries: readonly DuplicateHealingEntry[]
  /** 值不一致而被**跳过**的组（终值/修订，不许碰）。 */
  skipped: readonly Readonly<{ metricKey: string; periodKey: string; reason: 'values-differ' }>[]
}>

type StandardDuplicateRow = Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
  scheduledDate: string; sourceEventId: string; providerId: string; valuesJson: string
}>

const MEASURES = ['actual', 'previous', 'consensus'] as const

function measuresOf(valuesJson: string): Readonly<Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(valuesJson)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, value]) => [key, value.trim()]))
  } catch { return {} }
}

/** 三个测度逐一相等（缺值对缺值也算相等）：任何一处不同就**不是**重复。 */
export function sameReleaseValues(a: string, b: string): boolean {
  const left = measuresOf(a)
  const right = measuresOf(b)
  return MEASURES.every((measure) => (left[measure] ?? '') === (right[measure] ?? ''))
}

export function parkDuplicateRows(
  database: DatabaseSync,
  input: Readonly<{
    /** 只收这几组；不传＝全表扫（按国家+码+期次分组）。 */
    identities?: readonly Readonly<{ countryCode: string; metricKey: string; periodKey: string }>[]
    dryRun?: boolean
    /** 停靠行的 detectedAt（缺省用当前时刻）。 */
    detectedAt?: string
  }>
): DuplicateHealingReport {
  const { eventsTable } = calendarStandardTablePolicy
  const groups = input.identities ?? (database.prepare(`select country_code, metric_key, period_key
      from ${eventsTable} where row_kind = 'release' and identity_kind = 'code' and metric_key not like 'evt.%'
      group by country_code, metric_key, period_key having count(*) > 1`).all() as Record<string, unknown>[])
    .map((row) => ({ countryCode: String(row.country_code), metricKey: String(row.metric_key),
      periodKey: String(row.period_key) }))
  const detectedAt = input.detectedAt ?? new Date().toISOString()
  const entries: DuplicateHealingEntry[] = []
  const skipped: Array<Readonly<{ metricKey: string; periodKey: string; reason: 'values-differ' }>> = []
  for (const identity of groups) {
    const rows = (database.prepare(`select country_code, metric_key, period_key, first_scheduled_date,
        scheduled_date, source_event_id, source_provider_id, values_json from ${eventsTable}
        where country_code = ? and metric_key = ? and period_key = ? and row_kind = 'release'
        order by first_scheduled_date asc, scheduled_date asc`).all(identity.countryCode, identity.metricKey,
      identity.periodKey) as Record<string, unknown>[]).map((row) => ({
        countryCode: String(row.country_code), metricKey: String(row.metric_key), periodKey: String(row.period_key),
        firstScheduledDate: String(row.first_scheduled_date), scheduledDate: String(row.scheduled_date),
        sourceEventId: String(row.source_event_id), providerId: String(row.source_provider_id ?? 'unspecified'),
        valuesJson: String(row.values_json ?? '{}')
      }) as StandardDuplicateRow)
    if (rows.length < 2) continue
    const keeper = rows[0]!
    for (const row of rows.slice(1)) {
      if (!sameReleaseValues(keeper.valuesJson, row.valuesJson)) {
        skipped.push(Object.freeze({ metricKey: identity.metricKey, periodKey: identity.periodKey,
          reason: 'values-differ' as const }))
        continue
      }
      if (input.dryRun !== true) {
        // **先停靠**：写不进去就不删（否则这一笔在哪个表里都查不到了）。
        recordCalendarUnmapped(database, {
          providerId: row.providerId, sourceKey: row.sourceEventId, detectedAt,
          rawJson: JSON.stringify({
            metricKey: row.metricKey, periodKey: row.periodKey, countryCode: row.countryCode,
            scheduledDate: row.scheduledDate, duplicateOf: keeper.firstScheduledDate,
            healing: 'stock-duplicate-parked'
          }),
          reason: 'duplicate'
        })
        database.prepare(`delete from ${eventsTable} where country_code = ? and metric_key = ? and period_key = ?
          and first_scheduled_date = ? and source_event_id = ?`).run(row.countryCode, row.metricKey,
        row.periodKey, row.firstScheduledDate, row.sourceEventId)
      }
      entries.push(Object.freeze({ countryCode: row.countryCode, metricKey: row.metricKey,
        periodKey: row.periodKey, kept: keeper.firstScheduledDate, removed: row.firstScheduledDate,
        sourceEventId: row.sourceEventId }))
    }
  }
  return Object.freeze({ examined: groups.length, entries: Object.freeze(entries), skipped: Object.freeze(skipped) })
}
