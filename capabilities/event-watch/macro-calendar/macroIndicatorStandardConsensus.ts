import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardPolicy'
import { parseWebBackfillJson } from './macroCalendarWebBackfillValues'
import { parseSourceNumber } from './macroIndicatorSourceNumber'

/**
 * 标准表那一行给出来的「预期」（数据商问卷，或小弟网上回补的共识）。
 *
 * 取值优先级与标准行一致：**官方/源给的 consensus > 网上回补的 consensus**；两者都没有就是没有。
 * 这个数只在服务层读，渲染层拿到的已经是带 `asOf` 的读数。
 */
export type MacroIndicatorSurveyConsensus = Readonly<{ value: number; asOf: string }>

export function readSurveyConsensusForRelease(
  database: DatabaseSync,
  input: Readonly<{ metricKey: string; period: string; releaseAt?: string }>
): MacroIndicatorSurveyConsensus | undefined {
  const scheduledDate = typeof input.releaseAt === 'string' && input.releaseAt.length >= 10
    ? input.releaseAt.slice(0, 10)
    : undefined
  const columns = 'values_json, web_backfill_json, observed_at, scheduled_date'
  const rows = (scheduledDate === undefined
    ? database.prepare(`select ${columns} from ${calendarStandardTablePolicy.releasesView}
        where metric_key = ? and period_key = ?
        order by scheduled_date desc, observed_at desc limit 1`)
      .all(input.metricKey, input.period)
    : database.prepare(`select ${columns} from ${calendarStandardTablePolicy.releasesView}
        where metric_key = ? and period_key = ? and scheduled_date = ?
        order by observed_at desc limit 1`)
      .all(input.metricKey, input.period, scheduledDate)) as Record<string, unknown>[]
  for (const row of rows) {
    const official = jsonString(row.values_json, 'consensus')
    const officialValue = official === undefined ? undefined : parseSourceNumber(official)
    if (officialValue !== undefined) {
      const observed = typeof row.observed_at === 'string' && row.observed_at.trim() !== '' ? row.observed_at : undefined
      const fallback = typeof input.releaseAt === 'string' && input.releaseAt !== ''
        ? input.releaseAt : `${String(row.scheduled_date)}T00:00:00.000Z`
      return Object.freeze({ value: officialValue, asOf: observed ?? fallback })
    }
    let backfill: ReturnType<typeof parseWebBackfillJson> | undefined
    try { backfill = parseWebBackfillJson(row.web_backfill_json) } catch { backfill = undefined }
    const entry = backfill?.consensus
    const backfillValue = entry === undefined ? undefined : parseSourceNumber(entry.value)
    if (entry !== undefined && backfillValue !== undefined) {
      return Object.freeze({ value: backfillValue, asOf: entry.fetchedAt })
    }
  }
  return undefined
}

function jsonString(raw: unknown, key: string): string | undefined {
  if (typeof raw !== 'string') return undefined
  try {
    const value = (JSON.parse(raw) as Record<string, unknown>)[key]
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}
