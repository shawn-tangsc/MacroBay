import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy, hasActualValue } from './marketCalendarStandardTable'
import { pcePriceIndexCodePairs } from './marketCalendarPcePriceIndexCodes'

/**
 * **把 PCE 旧码行并回规范季调码行**（缺口型，每次启动跑；判据是当前库里还有没有旧码行）。
 *
 * - 同一主键（国家/规范码/期次/首次排期）已有官方行：把旧码行缺失的 actual/previous/consensus
 *   补进官方行（官方已有字段一个字不动），合并 numeric_json 与 value_source_providers，
 *   然后删掉旧码行，并把台账指到规范码；
 * - 规范行还没有：把旧码行的 metric_key 原地改成规范码，identity_kind 归 `code`。
 *
 * 不合并就删会丢数据；只改映射不迁存量，读者在下次采集之前仍看不到值，旧码行还会一直占着
 * 同一天的另一个事件。所以两半必须在同一笔事务里做。
 */
export const calendarPceCodeMergePolicy = Object.freeze({
  backupTable: 'mi_calendar_events__pce_canonical_v1'
})

export type PceCodeMergeReport = Readonly<{
  scanned: number
  merged: number
  renamed: number
  removedRows: number
}>

type JsonObject = Record<string, unknown>
type ValueFields = Readonly<{ actual?: string; previous?: string; consensus?: string }>

function parseObject(json: unknown): JsonObject | undefined {
  if (typeof json !== 'string') return undefined
  try {
    const parsed = JSON.parse(json) as unknown
    return typeof parsed === 'object' && parsed !== null ? parsed as JsonObject : undefined
  } catch { return undefined }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function valuesOf(json: unknown): ValueFields {
  const parsed = parseObject(json)
  if (parsed === undefined) return {}
  const actual = stringValue(parsed.actual)
  const previous = stringValue(parsed.previous)
  const consensus = stringValue(parsed.consensus)
  return {
    ...(actual === undefined ? {} : { actual }),
    ...(previous === undefined ? {} : { previous }),
    ...(consensus === undefined ? {} : { consensus })
  }
}

function providerList(json: unknown, extra: readonly (string | undefined)[] = []): string[] {
  let parsed: unknown
  if (typeof json === 'string') {
    try { parsed = JSON.parse(json) as unknown } catch { parsed = undefined }
  } else {
    parsed = json
  }
  const stored = Array.isArray(parsed)
    ? parsed.filter((value): value is string => typeof value === 'string')
    : []
  const out: string[] = []
  for (const value of [...stored, ...extra]) {
    if (value === undefined || value === '' || out.includes(value)) continue
    out.push(value)
  }
  return out
}

function mergedNumeric(targetJson: unknown, legacyJson: unknown): string | undefined {
  const target = parseObject(targetJson)
  const legacy = parseObject(legacyJson)
  if (target === undefined && legacy === undefined) return undefined
  const objectField = (source: JsonObject | undefined, key: string): JsonObject => {
    const value = source?.[key]
    return typeof value === 'object' && value !== null ? value as JsonObject : {}
  }
  const values = { ...objectField(legacy, 'values'), ...objectField(target, 'values') }
  const decimals = { ...objectField(legacy, 'decimals'), ...objectField(target, 'decimals') }
  const base = target ?? legacy ?? {}
  const merged: JsonObject = {
    ...base,
    state: Object.keys(values).length > 0 ? 'available' : (base.state ?? 'missing'),
    values,
    decimals
  }
  return JSON.stringify(merged)
}

export function mergePcePriceIndexRows(database: DatabaseSync): PceCodeMergeReport {
  const table = calendarStandardTablePolicy.eventsTable
  const ledger = calendarStandardTablePolicy.sourceIdsTable
  const pairByLegacy = new Map(pcePriceIndexCodePairs.map((pair) => [pair.legacyMetricKey, pair]))
  const legacyKeys = pcePriceIndexCodePairs.map((pair) => pair.legacyMetricKey)
  const placeholders = legacyKeys.map(() => '?').join(', ')
  const pending = (database.prepare(`select count(*) as n from ${table}
    where metric_key in (${placeholders})`).get(...legacyKeys) as { n: number }).n
  if (pending === 0) return { scanned: 0, merged: 0, renamed: 0, removedRows: 0 }

  const before = (database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n
  const report = { scanned: 0, merged: 0, renamed: 0, removedRows: 0 }
  database.exec('begin')
  try {
    database.exec(`create table if not exists ${calendarPceCodeMergePolicy.backupTable}
      as select * from ${table}`)
    const selectLegacy = database.prepare(`select * from ${table} where metric_key = ?
      order by first_scheduled_date, period_key`)
    const selectTarget = database.prepare(`select * from ${table}
      where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ? limit 1`)
    const deleteLegacy = database.prepare(`delete from ${table}
      where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
    const updateTarget = database.prepare(`update ${table} set
      values_json = ?,
      value_state = ?,
      numeric_json = coalesce(?, numeric_json),
      value_source_providers = ?,
      first_published_actual = coalesce(first_published_actual, ?),
      first_published_previous = coalesce(first_published_previous, ?),
      scheduled_at = coalesce(scheduled_at, ?),
      time_precision = case when time_precision = 'minute' or ? = 'minute' then 'minute' else time_precision end,
      event_type = coalesce(event_type, ?)
      where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
    const renameLegacy = database.prepare(`update ${table} set metric_key = ?, identity_kind = 'code'
      where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
    const repointLedger = database.prepare(`update ${ledger} set metric_key = ?
      where provider_id = ? and source_event_id = ?`)

    for (const legacyKey of legacyKeys) {
      const pair = pairByLegacy.get(legacyKey)!
      const rows = selectLegacy.all(legacyKey) as unknown as Record<string, unknown>[]
      for (const row of rows) {
        report.scanned += 1
        const countryCode = String(row.country_code)
        const periodKey = String(row.period_key)
        const firstScheduledDate = String(row.first_scheduled_date)
        const target = selectTarget.get(countryCode, pair.standardMetricKey, periodKey, firstScheduledDate) as
          Record<string, unknown> | undefined
        const legacyValues = valuesOf(row.values_json)
        if (target === undefined) {
          renameLegacy.run(pair.standardMetricKey, countryCode, legacyKey, periodKey, firstScheduledDate)
          repointLedger.run(pair.standardMetricKey, String(row.source_provider_id), String(row.source_event_id))
          report.renamed += 1
          continue
        }
        const targetValues = valuesOf(target.values_json)
        const mergedValues: ValueFields = {
          ...(legacyValues.actual === undefined ? {} : { actual: legacyValues.actual }),
          ...(legacyValues.previous === undefined ? {} : { previous: legacyValues.previous }),
          ...(legacyValues.consensus === undefined ? {} : { consensus: legacyValues.consensus }),
          ...(targetValues.actual === undefined ? {} : { actual: targetValues.actual }),
          ...(targetValues.previous === undefined ? {} : { previous: targetValues.previous }),
          ...(targetValues.consensus === undefined ? {} : { consensus: targetValues.consensus })
        }
        const mergedJson = JSON.stringify(mergedValues)
        const numeric = mergedNumeric(target.numeric_json, row.numeric_json)
        const providers = providerList(target.value_source_providers,
          [String(target.source_provider_id), String(row.source_provider_id),
            ...providerList(row.value_source_providers)])
        updateTarget.run(
          mergedJson,
          hasActualValue(mergedJson) ? 'present' : 'missing',
          numeric ?? null,
          JSON.stringify(providers),
          nullableString(row.first_published_actual),
          nullableString(row.first_published_previous),
          nullableString(row.scheduled_at),
          String(row.time_precision ?? 'date'),
          nullableString(row.event_type),
          countryCode, pair.standardMetricKey, periodKey, firstScheduledDate
        )
        repointLedger.run(pair.standardMetricKey, String(row.source_provider_id), String(row.source_event_id))
        deleteLegacy.run(countryCode, legacyKey, periodKey, firstScheduledDate)
        report.merged += 1
        report.removedRows += 1
      }
    }
    const after = (database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n
    if (after !== before - report.removedRows) {
      throw new Error(`pce code merge row count mismatch: before=${before} after=${after} removed=${report.removedRows}`)
    }
    const leftover = (database.prepare(`select count(*) as n from ${table}
      where metric_key in (${placeholders})`).get(...legacyKeys) as { n: number }).n
    if (leftover !== 0) throw new Error(`pce code merge left ${leftover} legacy rows`)
    database.exec('commit')
    return report
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
