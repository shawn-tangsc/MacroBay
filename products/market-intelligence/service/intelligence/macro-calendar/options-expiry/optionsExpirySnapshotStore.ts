import type { DatabaseSync } from 'node:sqlite'

import {
  optionsExpirySnapshotPolicy,
  type OptionsExpiryCurrency,
  type OptionsExpirySnapshot,
  type OptionsExpirySnapshotState
} from '@capabilities/event-watch/browser'

/**
 * `mi_options_expiry_snapshots` 的读写（R46 技术方案 §2.2、§6）。
 *
 * 四条硬规矩：
 * - **主键含 `observed_at`**：同一到期日每一轮留一条，读侧取最新；「同快照」由**同一行**保证。
 * - **`notional_usd` 是物化列**：验收要用独立复算对零误差；读时算会让复算变成同一份代码自证。
 * - **补不到就是补不到**：读侧返回空＝没有快照（未接入/读不到），绝不返回 0 或拿旧快照顶。
 * - **过期 30 天再删**：详情不要求历史（PRD §7）；到期日过了就没有读者，删掉不丢任何「今天能看到」的东西。
 */
const DAY_MS = 24 * 60 * 60 * 1_000

export function writeOptionsExpirySnapshots(
  database: DatabaseSync,
  snapshots: readonly OptionsExpirySnapshot[],
  sourceProviderId: string
): number {
  const statement = database.prepare(
    `insert into ${optionsExpirySnapshotPolicy.table}
       (expiry_date, currency, observed_at, source_provider_id,
        open_interest_total, open_interest_calls, open_interest_puts, notional_usd, state)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(expiry_date, currency, observed_at) do update set
       source_provider_id = excluded.source_provider_id,
       open_interest_total = excluded.open_interest_total,
       open_interest_calls = excluded.open_interest_calls,
       open_interest_puts = excluded.open_interest_puts,
       notional_usd = excluded.notional_usd,
       state = excluded.state`
  )
  for (const snapshot of snapshots) {
    statement.run(snapshot.expiryDate, snapshot.currency, snapshot.observedAt, sourceProviderId,
      snapshot.openInterestTotal, snapshot.openInterestCalls, snapshot.openInterestPuts,
      snapshot.notionalUsd, snapshot.state)
  }
  return snapshots.length
}

/**
 * 这些到期日的**最新**一行，按（到期日, 币种）。
 *
 * 一次查完（详情要 BTC 与 ETH 两条腿），不让页面为两条腿查两次——两次读可能落在两次采集之间，
 * 那就正好违反「同快照」。
 */
export function readLatestOptionsExpirySnapshots(
  database: DatabaseSync,
  expiryDates: readonly string[]
): readonly OptionsExpirySnapshot[] {
  const dates = [...new Set(expiryDates)].filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
  if (dates.length === 0) return Object.freeze([])
  const rows = database.prepare(
    `select expiry_date, currency, observed_at, open_interest_total, open_interest_calls,
            open_interest_puts, notional_usd, state
       from ${optionsExpirySnapshotPolicy.table}
      where expiry_date in (${dates.map(() => '?').join(', ')})
      order by expiry_date, currency, observed_at desc`
  ).all(...dates) as unknown as readonly SnapshotRow[]
  const latest = new Map<string, OptionsExpirySnapshot>()
  for (const row of rows) {
    const key = `${row.expiry_date}|${row.currency}`
    if (latest.has(key)) continue // order by observed_at desc：第一条就是最新
    latest.set(key, Object.freeze({
      expiryDate: row.expiry_date,
      currency: row.currency as OptionsExpiryCurrency,
      observedAt: row.observed_at,
      openInterestTotal: row.open_interest_total,
      openInterestCalls: row.open_interest_calls,
      openInterestPuts: row.open_interest_puts,
      notionalUsd: row.notional_usd,
      state: row.state as OptionsExpirySnapshotState,
      contracts: 0
    }))
  }
  return Object.freeze([...latest.values()])
}

/**
 * 删掉过期超过 30 天的快照；返回删了几行（诊断用）。
 *
 * **两条谓词，不是一条**（R46 §9，架构师 2026-11-26 第 7 条）：只按 `expiry_date` 删，未来到期日的行
 * 永远不满足这个条件——每小时一轮、每轮十几行，到那一天之前一直累积，而读侧只要最新一轮。
 * 双写期新表也有同一个谓词，两表各删各的。
 */
export function purgeOptionsExpirySnapshots(database: DatabaseSync, today: string): number {
  const instant = Date.parse(`${today}T00:00:00.000Z`)
  if (!Number.isFinite(instant)) return 0
  const cutoff = new Date(instant - optionsExpirySnapshotPolicy.purgeAfterDays * DAY_MS)
  const observedCutoff = cutoff.toISOString()
  const dayCutoff = cutoff.toISOString().slice(0, 10)
  const result = database.prepare(
    `delete from ${optionsExpirySnapshotPolicy.table} where observed_at < ? or expiry_date < ?`
  ).run(observedCutoff, dayCutoff)
  return Number(result.changes ?? 0)
}

type SnapshotRow = Readonly<{
  expiry_date: string
  currency: string
  observed_at: string
  open_interest_total: number
  open_interest_calls: number
  open_interest_puts: number
  notional_usd: number | null
  state: string
}>
