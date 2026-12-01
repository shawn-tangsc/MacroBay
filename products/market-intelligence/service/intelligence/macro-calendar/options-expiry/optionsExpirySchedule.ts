import type { DatabaseSync } from 'node:sqlite'

import { upsertCalendarStandardRow } from '../marketCalendarStandardTable'
import { optionsExpirySnapshotPolicy, type OptionsExpirySourceMonth } from './optionsExpiryAggregator'

/**
 * **期权主到期：日期由规则生成，事件行永远在**（R46 技术方案 §4）。
 *
 * 三条判据（改之前先读方案）：
 * 1. **每月最后一个周五 08:00 UTC**；季度末（3/6/9/12）是**同一天同一刻的同一行**，
 *    不额外生成——否则季度月会多出一条重复事件。
 * 2. **不依赖采集**：事件行只承载日程，数字来自快照表（`mi_options_expiry_snapshots`）。
 *    把行藏在采集之后，就是把「读不到」说成「没有」。
 * 3. **只走唯一写入口** `upsertCalendarStandardRow`；`values_json='{}'` + `value_state='missing'`，
 *    采集侧永远不写这行——它只写快照表（写完入口会按身份重算重要性档）。
 *
 * 不做作业、不入队：规则一年才变一次，启动跑一次最省事；幂等（同一身份 upsert 不新增行）。
 */
export const optionsExpirySchedulePolicy = Object.freeze({
  eventKey: 'evt.options-expiry',
  /** 全球事件：`GLB` 是契约允许的辖区，**不能落 `US`**（否则会进「美国」分组与只看美国的事实）。 */
  countryCode: 'GLB',
  /**
   * 到期时刻固定 08:00 UTC。**数值不在这里写第二遍**：引用聚合口径那一处，
   * 两处各写一个 8 时，改了一处就会生成一条落在窗口外的行（采集侧按另一处算）。
   */
  expiryHourUtc: optionsExpirySnapshotPolicy.expiryHourUtc,
  /** 写未来 14 个月：覆盖一整年 + 两个月的余量，规则跑一次够用一年。 */
  monthsAhead: 14,
  parserVersion: 'deribit-expiry-rule-v1',
  /** 季度月（UTC 月份）：只在读侧加一句「季度大到期」，**不进身份、不另生一行**。 */
  quarterMonths: [3, 6, 9, 12] as readonly number[],
  eventType: 'financial-event' as const,
  /** 源内稳定 id 的前缀：一条到期 = 一个身份。 */
  sourceEventIdPrefix: 'deribit:options-expiry:'
})

export type OptionsExpiryDate = Readonly<{
  /** 到期日，UTC 日历日 `YYYY-MM-DD`。 */
  day: string
  /** 到期瞬时（`08:00:00.000Z`）。 */
  scheduledAt: string
  /** 季度末：读侧据此加「季度大到期」，不影响身份。 */
  quarterly: boolean
}>

/** 写进标准表的一条：`basis` 说明这一天是源给的还是规则兜的（日志与排查要看得出）。 */
export type OptionsExpiryScheduledEntry = OptionsExpiryDate & Readonly<{
  /** `YYYY-MM`：一个月一条，身份仍是 `day`（`period_key`）。 */
  month: string
  basis: 'source' | 'rule'
}>

/** 同一个月、源与规则说的不一样：**两端值都留着**，只报不删。 */
export type OptionsExpiryScheduleDifference = Readonly<{
  month: string
  rule: Readonly<{ day: string; scheduledAt: string }>
  source: Readonly<{ day: string; scheduledAt: string }>
}>

/** 某年某月的**最后一个周五**，返回 `YYYY-MM-DD`（`month` 是 1–12）。 */
export function lastFridayOfMonth(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0))
  const offset = (last.getUTCDay() - 5 + 7) % 7
  return new Date(last.getTime() - offset * 86_400_000).toISOString().slice(0, 10)
}

/**
 * 未来 `months` 个月（含当月）的到期日；**同一月只有一条**，季度末不重复生成。
 *
 * `afterDay` 当天的到期日**保留**：它可能还没到 08:00，删掉就等于当天没有这条事件。
 */
export function optionsExpiryDates(afterDay: string, months: number = optionsExpirySchedulePolicy.monthsAhead): readonly OptionsExpiryDate[] {
  const after = afterDay.slice(0, 10)
  const anchor = new Date(`${after}T00:00:00.000Z`)
  if (Number.isNaN(anchor.getTime()) || !Number.isInteger(months) || months <= 0) return []
  const out: OptionsExpiryDate[] = []
  for (let offset = 0; offset < months; offset += 1) {
    const monthStart = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset, 1))
    const rule = ruleExpiryOfMonth(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1)
    if (rule.day < after) continue
    out.push(rule)
  }
  return Object.freeze(out)
}

/** **规则兜底的那一天**：某年某月的最后一个周五 08:00 UTC。源没给这个月时用它。 */
export function ruleExpiryOfMonth(year: number, month: number): OptionsExpiryDate {
  const day = lastFridayOfMonth(year, month)
  const hour = String(optionsExpirySchedulePolicy.expiryHourUtc).padStart(2, '0')
  return Object.freeze({
    day,
    scheduledAt: `${day}T${hour}:00:00.000Z`,
    quarterly: optionsExpirySchedulePolicy.quarterMonths.includes(Number(day.slice(5, 7)))
  })
}

/**
 * **源优先、规则兜底**（用户 2026-11-26 拍）：每个月一条，能拿到源就用源的日期与时刻。
 *
 * 三条判据都在这里，别处不再各判一次：
 * - 源给了这个月、且源给的这一天还没过 → 用源（**时刻也用源的**，不再套 08:00Z）；
 * - 否则规则那一天还没过 → 用规则。**兜底是硬要求**：采集没跑、代理不通、源没返回、解析失败，
 *   这条事件行照样在——宁可显示规则行，也不许那天没有这条事件；
 * - 两边都有且不同 → 记一条差异（只报不删；旧行的事另案，日历时序有审计要求）。
 */
export function mergeOptionsExpirySchedule(input: Readonly<{
  afterDay: string
  months?: number
  source?: readonly OptionsExpirySourceMonth[]
}>): Readonly<{ entries: readonly OptionsExpiryScheduledEntry[]; differences: readonly OptionsExpiryScheduleDifference[] }> {
  const after = input.afterDay.slice(0, 10)
  const months = input.months ?? optionsExpirySchedulePolicy.monthsAhead
  const anchor = new Date(`${after}T00:00:00.000Z`)
  if (Number.isNaN(anchor.getTime()) || !Number.isInteger(months) || months <= 0) {
    return Object.freeze({ entries: Object.freeze([]), differences: Object.freeze([]) })
  }
  const sourceByMonth = new Map((input.source ?? []).map((month) => [month.month, month]))
  const entries: OptionsExpiryScheduledEntry[] = []
  const differences: OptionsExpiryScheduleDifference[] = []
  for (let offset = 0; offset < months; offset += 1) {
    const monthStart = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset, 1))
    const month = monthStart.toISOString().slice(0, 7)
    const rule = ruleExpiryOfMonth(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1)
    const source = sourceByMonth.get(month)
    if (source !== undefined && (source.expiryDate !== rule.day || source.scheduledAt !== rule.scheduledAt)) {
      differences.push(Object.freeze({
        month,
        rule: Object.freeze({ day: rule.day, scheduledAt: rule.scheduledAt }),
        source: Object.freeze({ day: source.expiryDate, scheduledAt: source.scheduledAt })
      }))
    }
    const chosen = source !== undefined && source.expiryDate >= after
      ? { day: source.expiryDate, scheduledAt: source.scheduledAt, basis: 'source' as const }
      : rule.day >= after
        ? { day: rule.day, scheduledAt: rule.scheduledAt, basis: 'rule' as const }
        : undefined
    if (chosen === undefined) continue
    entries.push(Object.freeze({
      month,
      day: chosen.day,
      scheduledAt: chosen.scheduledAt,
      basis: chosen.basis,
      quarterly: optionsExpirySchedulePolicy.quarterMonths.includes(Number(chosen.day.slice(5, 7)))
    }))
  }
  return Object.freeze({ entries: Object.freeze(entries), differences: Object.freeze(differences) })
}

/** 只有差异那一段（采集那一轮用它记日志；判据仍是 `mergeOptionsExpirySchedule` 一份）。 */
export function optionsExpiryScheduleDifferences(input: Readonly<{
  afterDay: string
  months?: number
  source?: readonly OptionsExpirySourceMonth[]
}>): readonly OptionsExpiryScheduleDifference[] {
  return mergeOptionsExpirySchedule(input).differences
}

/**
 * 差异那一条日志的字段（照 `trading-day-rule-fallback` 的形状）：**两端值都在**，
 * 只报不删、不自动改规则。日志里能一眼看出是「源把日期挪了」还是「源把时刻挪了」。
 */
export function optionsExpiryScheduleDifferenceLine(
  difference: OptionsExpiryScheduleDifference
): Readonly<{ marker: 'options-expiry.schedule-difference'; month: string; rule: OptionsExpiryScheduleDifference['rule']; source: OptionsExpiryScheduleDifference['source'] }> {
  return Object.freeze({
    marker: 'options-expiry.schedule-difference' as const,
    month: difference.month,
    rule: difference.rule,
    source: difference.source
  })
}

/**
 * 把未来 14 个月的到期写进标准表。返回写了几条、以及这次覆盖的日期（日志用）。
 *
 * 同一身份重复调用是 upsert，不新增行；`values_json` 恒为 `{}`——数字只能来自快照表。
 */
export function writeOptionsExpirySchedule(
  database: DatabaseSync,
  input: Readonly<{ now: string; months?: number; source?: readonly OptionsExpirySourceMonth[] }>
): Readonly<{ written: number; dates: readonly OptionsExpiryScheduledEntry[]; differences: readonly OptionsExpiryScheduleDifference[] }> {
  const policy = optionsExpirySchedulePolicy
  const merged = mergeOptionsExpirySchedule({
    afterDay: input.now,
    ...(input.months === undefined ? {} : { months: input.months }),
    ...(input.source === undefined ? {} : { source: input.source })
  })
  const dates = merged.entries
  for (const date of dates) {
    upsertCalendarStandardRow(database, {
      countryCode: policy.countryCode,
      metricKey: policy.eventKey,
      periodKey: date.day,
      scheduledDate: date.day,
      scheduledAt: date.scheduledAt,
      firstScheduledDate: date.day,
      timePrecision: 'minute',
      status: 'scheduled',
      valuesJson: '{}',
      valueState: 'missing',
      eventType: policy.eventType,
      rowKind: 'release',
      sourceProviderId: 'deribit-options',
      sourceEventId: `${policy.sourceEventIdPrefix}${date.day}`,
      parserVersion: policy.parserVersion,
      observedAt: input.now,
      firstSeenAt: input.now
    })
  }
  return Object.freeze({ written: dates.length, dates, differences: merged.differences })
}
