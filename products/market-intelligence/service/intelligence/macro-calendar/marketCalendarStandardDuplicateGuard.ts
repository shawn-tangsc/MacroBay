import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardPolicy'

/**
 * **同一 (国家, 码, 期次) 只许一行**：这一笔该怎么落（2026-12-09 用户拍板，Chief「先做数据正确」）。
 *
 * 抽取理由：这段判据在 `marketCalendarStandardDualWrite` 里已经顶到体积门禁（466 行），
 * 而它自己又有一整套分支（同来源 / 跨来源 / 重复 / 改期 / 终值）。三件事分开读写更清楚：
 * 判据在这里、写行在 dualWrite、存量收口在 `marketCalendarStandardDuplicateHealing`。
 *
 * 三条口径（缺一条就会多出一行，真库都是这么来的）：
 * 1. **同来源、这一期已发布、值一致** → 重复：停靠 `duplicate`，不插第二行；
 * 2. **同来源、这一期还没值** → 同一次发布改期：写到已有行、只挪显示日期；
 * 3. **跨来源、那一期别家已发布且值一致** → 也算重复（真库 `US.CPI.SA.MOM / 2026-10`：
 *    BLS 0.4% 与 0xrouter 0.4% 两行就是这么来的——只看同来源时这道闸对它完全失效）。
 *    跨来源**未发布**的时不判重复、也不改期：两源都还没出数，谁都不是谁的重复，
 *    同一 `(国家, 码, 期次, 首发布日)` 本来就是主键，它们会落在同一行。
 *
 * 「重复」与「终值/修订」必须分开：同一期真的有第二次发布（密歇根初值/终值、二读 GDP），
 * 那**值不同**，照常各成一行。判据因此看值，不看日期。
 */
export type DuplicatePeriodVerdict =
  /** 停靠：`duplicateOf` 指向已经有那一份数的那一行（首发布日）。 */
  | Readonly<{ kind: 'duplicate'; duplicateOf: string }>
  /** 改期：写到已有行，把这个首发布日沿用下来。 */
  | Readonly<{ kind: 'reschedule'; rescheduledTo: string }>
  | Readonly<{ kind: 'fresh' }>

type PeriodRow = Readonly<{ first_scheduled_date: string; scheduled_date: string
  value_state: string | null; values_json: string }>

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

const hasActual = (valuesJson: string): boolean => {
  const actual = measuresOf(valuesJson).actual
  return actual !== undefined && actual !== ''
}

const isPublished = (row: PeriodRow): boolean => row.value_state === 'present' || hasActual(row.values_json)

/** 这一笔带的测度是否与已有行一致（缺席/空串＝这一笔没给，不算不同）。 */
function matches(candidate: PeriodRow, incoming: Readonly<{ actual?: string; previous?: string
  consensus?: string }>): boolean {
  const values = measuresOf(candidate.values_json)
  return MEASURES.every((measure) => {
    const value = incoming[measure]
    if (value === undefined || value.trim() === '') return true
    return (values[measure] ?? '') === value.trim()
  })
}

/** 这一笔有没有带值（任一测度非空）：**没带值的不许按「重复」停靠**。 */
function carriesAnyValue(input: Readonly<{ actual?: string; previous?: string; consensus?: string }>): boolean {
  return [input.actual, input.previous, input.consensus].some((value) => value !== undefined && value.trim() !== '')
}

export function duplicatePeriodVerdict(
  database: DatabaseSync,
  input: Readonly<{
    providerId: string
    countryCode: string
    metricKey: string
    periodKey: string
    sourceEventId: string
    /** 这一笔的排期日：只用于比较「同一天的另一份发布」，不参与重复判定。 */
    scheduledDate: string
    actual?: string
    previous?: string
    consensus?: string
  }>
): DuplicatePeriodVerdict {
  const { eventsTable } = calendarStandardTablePolicy
  const claim = [input.countryCode, input.metricKey, input.periodKey, input.sourceEventId] as const
  // 1) 同来源：它才是「同一份数据重发」的那一形，改期也只在同一个来源里成立。
  const sameSource = database.prepare(`select first_scheduled_date, scheduled_date, value_state, values_json
    from ${eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and source_provider_id = ?
      and source_event_id <> ?
    order by scheduled_date desc limit 1`)
    .get(claim[0], claim[1], claim[2], input.providerId, claim[3]) as PeriodRow | undefined
  if (sameSource !== undefined) {
    if (isPublished(sameSource) && matches(sameSource, input)) {
      return Object.freeze({ kind: 'duplicate', duplicateOf: sameSource.first_scheduled_date })
    }
    // 还没发布（没有实际值）＝同一次发布改期；已经发布而值不同＝终值/修订（照常新增）。
    if (!isPublished(sameSource)) {
      return Object.freeze({ kind: 'reschedule', rescheduledTo: sameSource.first_scheduled_date })
    }
    return Object.freeze({ kind: 'fresh' })
  }
  // 2) 跨来源：只认「别家已经发布、且值一致」这一形（重复）；未发布的一律不碰。
  const crossSource = database.prepare(`select first_scheduled_date, scheduled_date, value_state, values_json
    from ${eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and source_event_id <> ?
      and (value_state = 'present' or coalesce(values_json, '{}') like '%"actual"%')
    order by scheduled_date desc limit 1`)
    .get(claim[0], claim[1], claim[2], claim[3]) as PeriodRow | undefined
  /**
   * **跨来源这一形只认「带着同一份数重发」**：没带值的进来（旧源重放、只补历史的行）不能算重复——
   * 它只是同一件事又被另一家看到，照旧写到同一行（来源同权）。真机反例：0xRouter 旧源回放一条
   * 没有可用展示值的行，被这里当重复停靠，`written` 从 1 变成 0（`marketCalendarStandardBackfill`
   * 的「来源同权」用例钉住的正是它）。
   */
  if (crossSource !== undefined && isPublished(crossSource) && carriesAnyValue(input)
    && matches(crossSource, input)) {
    return Object.freeze({ kind: 'duplicate', duplicateOf: crossSource.first_scheduled_date })
  }
  return Object.freeze({ kind: 'fresh' })
}
