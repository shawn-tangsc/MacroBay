import type { DatabaseSync } from 'node:sqlite'

/**
 * **「没有可用手段」是可重试态，不是终态**（2026-12-10 真机事故，Chief 定档）。
 *
 * 事故：`searchWeb` 透传修好后，真库里那 6~8 条早先被写成 `status=unavailable / last_result=no-means`
 * 的行**从此再也不会被派**——读者的「补今天缺的」既不入队、也对不上数，看起来就是「点了没反应」。
 *
 * 分档只在这一处（不新造列，也不改状态闭集）：
 * - `attempts-exhausted`（次数用满）→ **真终态**：自动不派、手动也不重开。
 * - 四档「没手段」（`host-hook-missing` / `search-disabled` / `not-authorized` /
 *   `provider-not-ready`，含历史遗留的笼统 `no-means`）→ **可重试态**：读者点一次就重开；
 *   自动拍次也会再试（手段恢复后不必等新事件）。
 * - 其余 `unavailable`（如 `user-edited-present`：读者自己填过）→ 也按终态处理，那是「不该再查」。
 *
 * 为什么用 `last_result` 判而不是加状态值：两张队列表的 `status` 都有 CHECK 闭集，加值要重建表、
 * 迁移旧库；而 `last_result` 本来就带着细分码（`b610763b8`），判据放一处即可，读写两侧共用。
 */
export const webBackfillTerminalResult = 'attempts-exhausted'

/** 四档「没手段」＋历史遗留的笼统写法。 */
export const webBackfillRetryableAbsences = Object.freeze([
  'no-means', 'host-hook-missing', 'search-disabled', 'not-authorized', 'provider-not-ready'
] as const)

export type WebBackfillRetryableAbsence = typeof webBackfillRetryableAbsences[number]

/**
 * 这一行「还能不能再试」（唯一判据）：`unavailable` 且原因是没手段 → 能；其余 `unavailable`
 * （次数用满、读者手填过）→ 不能。
 */
export function isRetryableAbsence(status: string, lastResult: string | null | undefined): boolean {
  if (status !== 'unavailable') return false
  const result = lastResult ?? ''
  return (webBackfillRetryableAbsences as readonly string[]).includes(result)
}

export type WebBackfillAbsenceRequeue = Readonly<{ backfill: number; metadata: number }>

/**
 * **存量治愈**（幂等）：把「`unavailable` 且原因是没手段」的队列行重开成 `pending`，
 * `next_attempt_at` 提到给定的时刻，`attempts` **不加不减**（没发过请求，不算尝试）。
 * `attempts-exhausted` 的行一条不动。
 *
 * 启动迁移跑一次；再跑一次改 0 行（判据就是「`status = 'unavailable'`」这一条，重开后不再命中）。
 */
export function requeueWebBackfillAbsences(
  database: DatabaseSync,
  input: Readonly<{ nowMs: number }>
): WebBackfillAbsenceRequeue {
  const now = new Date(input.nowMs).toISOString()
  const retryable = webBackfillRetryableAbsences as readonly string[]
  const marks = retryable.map(() => '?').join(',')
  const reopen = (table: string): number => {
    const tableExists = database.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`)
      .get(table)
    if (tableExists === undefined) return 0
    return Number(database.prepare(`update ${table} set status = 'pending', next_attempt_at = ?
      where status = 'unavailable' and last_result in (${marks})`)
      .run(now, ...retryable).changes)
  }
  // 两表的主键不同（metadata 是 (event_key, field)，backfill 是 (value_key, measure)），
  // 但这里整行重开、不需要键列。
  return Object.freeze({
    backfill: reopen('mi_calendar_web_backfill'),
    metadata: reopen('mi_calendar_web_metadata')
  })
}
