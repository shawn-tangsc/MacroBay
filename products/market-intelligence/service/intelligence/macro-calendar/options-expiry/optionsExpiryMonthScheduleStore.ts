import type { DatabaseSync } from 'node:sqlite'

import type { OptionsExpirySourceMonth } from '@capabilities/event-watch/browser'

/**
 * **源说每个月哪天几点到期**（用户 2026-11-26 拍：源优先、规则兜底）。
 *
 * 为什么单独一张表、而不是从快照表推：
 * - 快照表只有**日期**，没有源给的**时刻**——而这次要的正是时刻（不再套 08:00Z）；
 * - 快照是「规模」，只有面值、摘要都齐的月份才有行；到期日程不该被规模侧的丢弃连累。
 *
 * 一条规矩：**一个月一行**（`month` 是主键）。同一轮再写是 upsert，不新增行；
 * 读侧永远给最新一轮写进来的那份，源没给这个月就没有这行——**没有行就是「源没给」**，
 * 由 `mergeOptionsExpirySchedule` 退回规则，而不是在这里编一个值。
 */
export function writeOptionsExpiryMonthSchedule(
  database: DatabaseSync,
  months: readonly OptionsExpirySourceMonth[],
  observedAt: string,
  sourceProviderId: string
): number {
  const statement = database.prepare(
    `insert into mi_options_expiry_month_schedule
       (month, expiry_date, scheduled_at, observed_at, source_provider_id)
     values (?, ?, ?, ?, ?)
     on conflict(month) do update set
       expiry_date = excluded.expiry_date,
       scheduled_at = excluded.scheduled_at,
       observed_at = excluded.observed_at,
       source_provider_id = excluded.source_provider_id`
  )
  for (const month of months) {
    statement.run(month.month, month.expiryDate, month.scheduledAt, observedAt, sourceProviderId)
  }
  return months.length
}

/** 全表读（一个月一行，最多二十来行）。**读不出来就抛**，由调用方退回规则并留底。 */
export function readOptionsExpiryMonthSchedule(database: DatabaseSync): readonly OptionsExpirySourceMonth[] {
  const rows = database.prepare(
    `select month, expiry_date, scheduled_at
       from mi_options_expiry_month_schedule
      order by month`
  ).all() as unknown as readonly Readonly<{ month: string; expiry_date: string; scheduled_at: string }>[]
  return Object.freeze(rows.map((row) => Object.freeze({
    month: row.month,
    expiryDate: row.expiry_date,
    scheduledAt: row.scheduled_at
  })))
}
