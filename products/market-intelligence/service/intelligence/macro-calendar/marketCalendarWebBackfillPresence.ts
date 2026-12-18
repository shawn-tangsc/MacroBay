import type { DatabaseSync } from 'node:sqlite'

import { parseWebBackfillJson, type CalendarWebBackfillMeasure } from '@capabilities/event-watch/browser'
import { calendarStandardTablePolicy } from '@capabilities/event-watch/browser'

/**
 * **这一条的哪个测度已经有值了**（2026-12-16 抽出来；判据只此一处）。
 *
 * 两个地方问它，问的是同一个事实：
 * 1. **入队扫描**（`candidatesOf`）：没值才进待跑表；
 * 2. **派单前复核**（`closeWebBackfillIfValuePresent`）：入队时没值、值后来到了——队列要当场收口。
 *
 * 以前第 2 处不存在，于是 2026-12-15 PPI 那两条：发布 +10 分钟入队时值还没到，30 分钟后源把值落库，
 * 队列仍按每小时继续派 analyst 上网找，每次 `not-found` 都在殿上写一行失败——两条假失败就是这么来的。
 */
export function webBackfillHasMeasure(
  valuesJson: unknown,
  webBackfillJson: unknown
): Readonly<Record<'actual' | 'previous' | 'consensus', boolean>> {
  const values = readCalendarValues(valuesJson)
  const backfill = parseWebBackfillJson(webBackfillJson)
  return Object.freeze({
    actual: (values.actual ?? '').trim() !== '' || backfill.actual !== undefined,
    previous: (values.previous ?? '').trim() !== '' || backfill.previous !== undefined,
    consensus: (values.consensus ?? '').trim() !== '' || backfill.consensus !== undefined
  })
}

/** 标准行 `values_json` 里的三个展示串；坏 JSON / 非字符串一律当「没记」。 */
export function readCalendarValues(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== 'string') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch { return {} }
}

const EVENTS = 'mi_calendar_web_backfill'

/**
 * **值已经在库里 → 当场把这一行收口**（`status='found'`、`last_result='value-present'`），返回收口没有。
 *
 * 三条边界：
 * - 判据问 `webBackfillHasMeasure`：与入队、与 `webBackfillEligibility` 的 `hasMeasure` 同一个事实；
 * - **读不到那一行就不收**：不拿「读不到」当「值已到」，那一行照旧按原节奏派；
 * - 只在给定的状态档里收（`pending`＝派单前；`running`＝认领之后再做一次，防并发/重试再派）。
 *
 * 这不是写值：值早就在标准行里了，这里只把队列这一行关掉，不调 analyst、不写失败行、不记尝试次数
 * （一次尝试都没有发生）。
 */
export function closeWebBackfillIfValuePresent(
  database: DatabaseSync,
  row: Readonly<{ valueKey: string; measure: CalendarWebBackfillMeasure }>,
  statuses: readonly ('pending' | 'running')[] = ['pending']
): boolean {
  const [country, metric, period] = row.valueKey.split('|')
  if (country === undefined || metric === undefined || period === undefined) return false
  const latest = database.prepare(`select values_json, web_backfill_json
    from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and row_kind = 'release'
    order by scheduled_date desc limit 1`).get(country, metric, period) as
    { values_json?: unknown; web_backfill_json?: unknown } | undefined
  if (latest === undefined) return false
  if (webBackfillHasMeasure(latest.values_json, latest.web_backfill_json)[row.measure] !== true) return false
  const placeholders = statuses.map(() => '?').join(',')
  const changes = database.prepare(`update ${EVENTS} set status = 'found', last_result = 'value-present'
    where value_key = ? and measure = ? and status in (${placeholders})`)
    .run(row.valueKey, row.measure, ...statuses).changes
  return Number(changes) === 1
}
