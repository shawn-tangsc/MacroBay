import type { DatabaseSync } from 'node:sqlite'

import { upsertCalendarStandardRow } from '../marketCalendarStandardTable'
import { optionsExpirySnapshotPolicy } from './optionsExpiryAggregator'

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
  const anchor = new Date(`${afterDay.slice(0, 10)}T00:00:00.000Z`)
  if (Number.isNaN(anchor.getTime()) || !Number.isInteger(months) || months <= 0) return []
  const out: OptionsExpiryDate[] = []
  for (let offset = 0; offset < months; offset += 1) {
    const monthStart = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset, 1))
    const day = lastFridayOfMonth(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1)
    if (day < afterDay.slice(0, 10)) continue
    const hour = String(optionsExpirySchedulePolicy.expiryHourUtc).padStart(2, '0')
    out.push(Object.freeze({
      day,
      scheduledAt: `${day}T${hour}:00:00.000Z`,
      quarterly: optionsExpirySchedulePolicy.quarterMonths.includes(Number(day.slice(5, 7)))
    }))
  }
  return Object.freeze(out)
}

/**
 * 把未来 14 个月的到期写进标准表。返回写了几条、以及这次覆盖的日期（日志用）。
 *
 * 同一身份重复调用是 upsert，不新增行；`values_json` 恒为 `{}`——数字只能来自快照表。
 */
export function writeOptionsExpirySchedule(
  database: DatabaseSync,
  input: Readonly<{ now: string; months?: number }>
): Readonly<{ written: number; dates: readonly OptionsExpiryDate[] }> {
  const policy = optionsExpirySchedulePolicy
  const dates = optionsExpiryDates(input.now, input.months)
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
  return Object.freeze({ written: dates.length, dates })
}
