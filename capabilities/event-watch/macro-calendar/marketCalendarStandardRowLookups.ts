/**
 * 标准表的**按源内 id 查找 / 未映射记录 / 原地转正**（体积门禁抽离，2026-12-02）。
 *
 * 从 `marketCalendarStandardTable` 整块搬出来：那一笔要给标准行加结构日程四列，
 * 文件从 496 行涨到 517、越过 500 行上限。抽的是「查与记」这一组，不是语义——
 * 判据、口径、注释都原样搬，调用点一个不改（原文件仍从这里转发同名导出）。
 */
import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardPolicy'
import type { CalendarIdentityKind, CalendarUnmappedReason } from './marketCalendarStandardTable'

/** 取 `raw_json` 里某个字段的原文值（取不到返回 null，供 SQL 比较；不解析成业务类型）。 */
function jsonField(rawJson: string, field: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const value = (parsed as Record<string, unknown>)[field]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null
  } catch {
    return null
  }
}

/** 没映射上的行：进 `unmapped`，**不进日历**；补上映射后按 `raw_json` 重放。 */
export function recordCalendarUnmapped(database: DatabaseSync, input: Readonly<{
  providerId: string; sourceKey: string; detectedAt: string; rawJson: string; reason: CalendarUnmappedReason
}>): void {
  const { unmappedTable } = calendarStandardTablePolicy
  // **一个源 id 只一条**（Chief 2026-11-18）：第一次失败记 `first_seen_at`，之后再失败只把
  // `last_seen_at` 往前推、原因覆盖成当前那条——主表里不堆历史原因，`reason` 永远只有一个当前值。
  /**
   * **同一场发布只落一条**（Chief 2026-11-18）：源对同一场发布发中英文两条，`source_key` 末段不同，
   * 但 `indicatorId` 与 `scheduledAt` 相同——那就是同一件事，中英只是标签。
   * 判据：库里已有同 provider、同 `indicatorId`、同 `scheduledAt` 的记录 → 不再新增，
   * 只把 `last_seen_at` 往前推（原因也不覆盖：先到那条是「第一次没进去」的事实）。
   */
  const sameRelease = database.prepare(`select rowid from ${unmappedTable}
    where provider_id = ? and json_extract(raw_json, '$.scheduledAt') = ?
      -- indicatorId 在 JSON 里是数字、传进来是字符串：按文本比，否则永远不相等（实测踩过）。
      and cast(json_extract(raw_json, '$.indicatorId') as text) = ? limit 1`).get(
    input.providerId, jsonField(input.rawJson, 'scheduledAt'), jsonField(input.rawJson, 'indicatorId'))
  if (sameRelease !== undefined) {
    database.prepare(`update ${unmappedTable} set last_seen_at = ? where rowid = ?`)
      .run(input.detectedAt, (sameRelease as { rowid: number }).rowid)
    return
  }
  database.prepare(`insert into ${unmappedTable}
    (provider_id, source_key, detected_at, raw_json, reason, first_seen_at, last_seen_at)
    values (?, ?, ?, ?, ?, ?, ?)
    on conflict(provider_id, source_key) do update set
      last_seen_at = excluded.last_seen_at, reason = excluded.reason`)
    .run(input.providerId, input.sourceKey, input.detectedAt, input.rawJson, input.reason,
      input.detectedAt, input.detectedAt)
}

/**
 * **原地转正**：这个源内 id 原来是 `source` 身份，现在补上映射了，就把同一行的 `metric_key`
 * 换成标准码、`identity_kind` 改成 `code`。**不新增行**——否则每补一次映射，历史里就多一条
 * 重复，而重复比缺一行更难发现（日历上同一天两个一样的名字）。
 */
export function promoteCalendarStandardRowToCode(database: DatabaseSync, input: Readonly<{
  sourceProviderId: string; sourceEventId: string; metricKey: string
}>): void {
  const { eventsTable } = calendarStandardTablePolicy
  database.prepare(`update ${eventsTable} set metric_key = ?, identity_kind = 'code'
    where source_provider_id = ? and source_event_id = ? and identity_kind = 'source'`)
    .run(input.metricKey, input.sourceProviderId, input.sourceEventId)
}

/** 按**源内 id** 找回同一次发布（`source_provider_id` + `source_event_id`）。 */
export function findCalendarStandardRowBySource(database: DatabaseSync, input: Readonly<{
  sourceProviderId: string; sourceEventId: string
}>): Readonly<{ countryCode: string; metricKey: string; periodKey: string
  firstScheduledDate: string; sourceEventId: string; identityKind: CalendarIdentityKind }> | undefined {
  const { eventsTable } = calendarStandardTablePolicy
  const row = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, source_event_id,
    identity_kind from ${eventsTable} where source_provider_id = ? and source_event_id = ? limit 1`)
    .get(input.sourceProviderId, input.sourceEventId) as Record<string, unknown> | undefined
  return row === undefined ? undefined : {
    countryCode: String(row.country_code), metricKey: String(row.metric_key),
    periodKey: String(row.period_key), firstScheduledDate: String(row.first_scheduled_date),
    sourceEventId: String(row.source_event_id),
    identityKind: (String(row.identity_kind) === 'source' ? 'source' : 'code') as CalendarIdentityKind
  }
}
