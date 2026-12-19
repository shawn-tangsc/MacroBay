import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

/**
 * 一次性清理误记的定时采集工作记录（用户 2026-12-18）：
 * 定时采集只进 zsh 流水、不进任务列表；之前 `collect:%` 开头的行是误记。
 *
 * 规矩：
 * - 启动迁移里跑，幂等（没有 collect 行就什么都不做）；
 * - 单事务；只删 `work_key LIKE 'collect:%'`，其余工作记录一行不动，并对账行数；
 * - 删前把整行备份进 `agent_hall_work_log_purged_collect`，可恢复、可审计。
 */
export const PURGED_COLLECT_WORK_LOG_TABLE = 'agent_hall_work_log_purged_collect'
const PURGED_WORK_KEY_PATTERN = 'collect:%'

export type CollectionWorkLogPurgeReport = Readonly<{ removed: number; backedUp: number }>

function countRows(database: DatabaseSync, table: string): number {
  const row = database.prepare(`select count(*) as total from ${table}`).get() as Record<string, unknown> | undefined
  return Number(row?.total ?? 0)
}

export function purgeMistakenCollectionWorkLogs(database: DatabaseSync): CollectionWorkLogPurgeReport {
  const table = workLogPolicy.table
  const targets = database
    .prepare(`select count(*) as total from ${table} where work_key LIKE ?`)
    .get(PURGED_WORK_KEY_PATTERN) as Record<string, unknown> | undefined
  const targetCount = Number(targets?.total ?? 0)
  if (targetCount === 0) return Object.freeze({ removed: 0, backedUp: 0 })
  const before = countRows(database, table)
  database.exec('BEGIN IMMEDIATE')
  try {
    database.exec(
      `CREATE TABLE IF NOT EXISTS ${PURGED_COLLECT_WORK_LOG_TABLE} AS `
        + `SELECT *, '' AS purged_at FROM ${table} WHERE 0`
    )
    const purgedAt = new Date().toISOString()
    const backedUp = database
      .prepare(`insert into ${PURGED_COLLECT_WORK_LOG_TABLE} select *, ? from ${table} where work_key LIKE ?`)
      .run(purgedAt, PURGED_WORK_KEY_PATTERN)
    const removed = database
      .prepare(`delete from ${table} where work_key LIKE ?`)
      .run(PURGED_WORK_KEY_PATTERN)
    const after = countRows(database, table)
    if (
      Number(removed.changes) !== targetCount
      || Number(backedUp.changes) !== targetCount
      || after !== before - targetCount
    ) {
      throw new Error(`collect-work-log-purge-reconcile-failed: before=${before} removed=${Number(removed.changes)} after=${after}`)
    }
    database.exec('COMMIT')
    return Object.freeze({ removed: targetCount, backedUp: Number(backedUp.changes) })
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      /* 回滚失败保留原错误 */
    }
    throw error
  }
}
