import type { DatabaseSync } from 'node:sqlite'

import type { OptionsExpiryPeriodRow, OptionsExpiryRoundSummary } from './optionsExpiryAggregator'

/**
 * `mi_options_expiry_days` / `mi_options_expiry_rounds` 的读写（R46 §2.1、§2.2，迁移 v25）。
 *
 * 四条硬规矩：
 * - **一轮一个事务**：当天各档的行 + 那一轮的分母同事务落库。半轮不许落库——半轮的合计是错的。
 * - **幂等**：主键含 `observed_at`，同轮重跑 `on conflict … do update`，不加行。
 * - **分母只在 rounds 存一份**，行里不拷；「一轮一值」由主键保证。
 * - **补不到就是补不到**：没有行＝读不到，绝不写 0 行占位。
 */
const DAY_MS = 24 * 60 * 60 * 1_000
/** 与旧表同一个保留期口径（详情不要求历史，PRD §7）。 */
const PURGE_AFTER_DAYS = 30

export const optionsExpiryDaysTable = Object.freeze({
  days: 'mi_options_expiry_days',
  rounds: 'mi_options_expiry_rounds',
  purgeAfterDays: PURGE_AFTER_DAYS
})

export function writeOptionsExpiryRound(
  database: DatabaseSync,
  rows: readonly OptionsExpiryPeriodRow[],
  round: OptionsExpiryRoundSummary | undefined,
  sourceProviderId: string
): number {
  const statement = database.prepare(
    `insert into ${optionsExpiryDaysTable.days}
       (expiry_date, currency, settlement_period, expiry_at, observed_at, source_provider_id,
        notional_usd, open_interest_total, open_interest_calls, open_interest_puts, state, missing_cause, contract_count)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(expiry_date, currency, settlement_period, observed_at, source_provider_id) do update set
       expiry_at = excluded.expiry_at,
       notional_usd = excluded.notional_usd,
       open_interest_total = excluded.open_interest_total,
       open_interest_calls = excluded.open_interest_calls,
       open_interest_puts = excluded.open_interest_puts,
       state = excluded.state,
       missing_cause = excluded.missing_cause,
       contract_count = excluded.contract_count`
  )
  const roundStatement = database.prepare(
    `insert into ${optionsExpiryDaysTable.rounds}
       (observed_at, source_provider_id, total_notional_usd, state, scope_row_count)
     values (?, ?, ?, ?, ?)
     on conflict(observed_at, source_provider_id) do update set
       total_notional_usd = excluded.total_notional_usd,
       state = excluded.state,
       scope_row_count = excluded.scope_row_count`
  )
  // 一轮一个事务：行与分母一起成功或一起失败。调用方不许在这个区间里再写别的表。
  database.exec('begin')
  try {
    for (const row of rows) {
      statement.run(row.expiryDate, row.currency, row.settlementPeriod, row.expiryAt, row.observedAt,
        sourceProviderId, row.notionalUsd, row.openInterestTotal, row.openInterestCalls, row.openInterestPuts,
        row.state, row.missingCause ?? null, row.contracts)
    }
    if (round !== undefined) {
      roundStatement.run(round.observedAt, sourceProviderId, round.totalNotionalUsd, round.state,
        round.scopeRowCount)
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  return rows.length
}

/**
 * 保留期**两条谓词**（R46 §9）：
 * - `observed_at < now-N`：旧轮；
 * - `expiry_date < today-N`：过了好一阵的到期日。
 *
 * 只按 `expiry_date` 删会漏掉未来到期日（它们永远不满足），而每小时一轮、每轮十几行，
 * 到那一天之前会一直累积。旧表同一漏洞由它自己的 purge 一并改。
 */
export function purgeOptionsExpiryDays(database: DatabaseSync, today: string): number {
  const instant = Date.parse(`${today}T00:00:00.000Z`)
  if (!Number.isFinite(instant)) return 0
  const observedCutoff = new Date(instant - optionsExpiryDaysTable.purgeAfterDays * DAY_MS).toISOString()
  const dayCutoff = new Date(instant - optionsExpiryDaysTable.purgeAfterDays * DAY_MS).toISOString().slice(0, 10)
  database.exec('begin')
  try {
    const days = database.prepare(
      `delete from ${optionsExpiryDaysTable.days} where observed_at < ? or expiry_date < ?`
    ).run(observedCutoff, dayCutoff)
    const rounds = database.prepare(
      `delete from ${optionsExpiryDaysTable.rounds} where observed_at < ?`
    ).run(observedCutoff)
    database.exec('commit')
    return Number(days.changes) + Number(rounds.changes)
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

export type OptionsExpiryDayRowRecord = Readonly<{
  expiryDate: string
  currency: string
  settlementPeriod: string
  expiryAt: string
  observedAt: string
  notionalUsd: number | null
  openInterestTotal: number | null
  /** 持仓量（不是占比）：当日占比由读侧用 Σcalls / Σoi_total 现算。 */
  openInterestCalls: number | null
  openInterestPuts: number | null
  state: string
  missingCause: string | null
  contractCount: number
}>

/** 某一天**它自己那一轮**的全部档位行（该天该币种最大 `observed_at`）。 */
export function readOptionsExpiryDayRows(
  database: DatabaseSync,
  days: readonly string[]
): readonly OptionsExpiryDayRowRecord[] {
  const wanted = [...new Set(days)].filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
  if (wanted.length === 0) return Object.freeze([])
  const rows = database.prepare(
    `select expiry_date, currency, settlement_period, expiry_at, observed_at, notional_usd,
            open_interest_total, open_interest_calls, open_interest_puts, state, missing_cause, contract_count
       from ${optionsExpiryDaysTable.days}
      where expiry_date in (${wanted.map(() => '?').join(', ')})
      order by expiry_date, currency, observed_at desc, settlement_period`
  ).all(...wanted) as unknown as readonly {
    expiry_date: string; currency: string; settlement_period: string; expiry_at: string
    observed_at: string; notional_usd: number | null; open_interest_total: number | null
    open_interest_calls: number | null; open_interest_puts: number | null; state: string
    missing_cause: string | null; contract_count: number
  }[]
  // 每一天每一币种只留**最新那个 `observed_at`** 的所有档：同一天不混轮。
  const latest = new Map<string, string>()
  for (const row of rows) {
    const key = `${row.expiry_date}|${row.currency}`
    const seen = latest.get(key)
    if (seen === undefined || row.observed_at > seen) latest.set(key, row.observed_at)
  }
  return Object.freeze(rows
    .filter((row) => latest.get(`${row.expiry_date}|${row.currency}`) === row.observed_at)
    .map((row) => Object.freeze({
      expiryDate: row.expiry_date,
      currency: row.currency,
      settlementPeriod: row.settlement_period,
      expiryAt: row.expiry_at,
      observedAt: row.observed_at,
      notionalUsd: row.notional_usd,
      openInterestTotal: row.open_interest_total,
      openInterestCalls: row.open_interest_calls,
      openInterestPuts: row.open_interest_puts,
      state: row.state,
      missingCause: row.missing_cause,
      contractCount: row.contract_count
    })))
}

/**
 * 这个月在表里**有行的那些到期日**（`YYYY-MM-DD`，去重、升序）。
 *
 * 为什么需要它：`mi_calendar_events` 里的到期事件只写月/季档（每月一条），日/周档只作数据行。
 * 读侧原先只从事件行推「问哪几天」，于是 11-26 / 12-04 这些**有数、没有事件行**的日子从来没被问过
 * ——数据在表里，界面看不到（2026-11-26 用户看到的真机现象）。
 *
 * 只按 `expiry_date` 的月份前缀取（它是主键首列，走索引，不扫整表）。表还没建/读不出来时返回空：
 * 那是「这张表给不出天」，不是「这个月没有到期」——调用方还要并上事件行那边的天。
 */
export function readOptionsExpiryDaysInMonth(database: DatabaseSync, month: string): readonly string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Object.freeze([])
  const year = Number(month.slice(0, 4))
  const monthNumber = Number(month.slice(5, 7))
  // 区间上界是下个月 1 号（`expiry_date` 是 `YYYY-MM-DD`，字典序即时间序），不用 `like '%'` 拼串。
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`
  try {
    const rows = database.prepare(
      `select distinct expiry_date from ${optionsExpiryDaysTable.days}
        where expiry_date >= ? and expiry_date < ?
        order by expiry_date`
    ).all(`${month}-01`, `${next}-01`) as unknown as readonly { expiry_date: string }[]
    return Object.freeze(rows.map((row) => row.expiry_date))
  } catch { return Object.freeze([]) }
}

export type OptionsExpiryRoundRecord = Readonly<{
  observedAt: string
  totalNotionalUsd: number | null
  state: string
  scopeRowCount: number
}>

export function readOptionsExpiryRounds(
  database: DatabaseSync,
  observedAt: readonly string[],
  sourceProviderId: string
): readonly OptionsExpiryRoundRecord[] {
  const wanted = [...new Set(observedAt)]
  if (wanted.length === 0) return Object.freeze([])
  const rows = database.prepare(
    `select observed_at, total_notional_usd, state, scope_row_count
       from ${optionsExpiryDaysTable.rounds}
      where source_provider_id = ? and observed_at in (${wanted.map(() => '?').join(', ')})`
  ).all(sourceProviderId, ...wanted) as unknown as readonly {
    observed_at: string; total_notional_usd: number | null; state: string; scope_row_count: number
  }[]
  return Object.freeze(rows.map((row) => Object.freeze({
    observedAt: row.observed_at,
    totalNotionalUsd: row.total_notional_usd,
    state: row.state,
    scopeRowCount: row.scope_row_count
  })))
}

/** 某一轮的**全部行**（不按天筛）：判据要算「当月最大」，必须看得到同一轮里该月的每一天。 */
export function readOptionsExpiryRoundRows(
  database: DatabaseSync,
  observedAt: string,
  sourceProviderId: string
): readonly OptionsExpiryDayRowRecord[] {
  const rows = database.prepare(
    `select expiry_date, currency, settlement_period, expiry_at, observed_at, notional_usd,
            open_interest_total, open_interest_calls, open_interest_puts, state, missing_cause, contract_count
       from ${optionsExpiryDaysTable.days}
      where observed_at = ? and source_provider_id = ?
      order by expiry_date, currency, settlement_period`
  ).all(observedAt, sourceProviderId) as unknown as readonly {
    expiry_date: string; currency: string; settlement_period: string; expiry_at: string
    observed_at: string; notional_usd: number | null; open_interest_total: number | null
    open_interest_calls: number | null; open_interest_puts: number | null; state: string
    missing_cause: string | null; contract_count: number
  }[]
  return Object.freeze(rows.map((row) => Object.freeze({
    expiryDate: row.expiry_date, currency: row.currency, settlementPeriod: row.settlement_period,
    expiryAt: row.expiry_at, observedAt: row.observed_at, notionalUsd: row.notional_usd,
    openInterestTotal: row.open_interest_total, openInterestCalls: row.open_interest_calls,
    openInterestPuts: row.open_interest_puts, state: row.state, missingCause: row.missing_cause,
    contractCount: row.contract_count
  })))
}
