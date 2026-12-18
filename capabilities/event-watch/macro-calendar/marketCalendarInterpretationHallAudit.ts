import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import type { DatabaseSync } from 'node:sqlite'

/**
 * **「写对了但没人读」自检**（Chief 2026-12-11）：W8 那 14 条解读行一度只写进了日历库，而殿（`agent_hall_work_log`）
 * 读的是分析库——写成功、也没有失败日志，却谁都不读不到。人肉比对两个库才发现的，所以补一条自检。
 *
 * 两侧数量：
 * - 解读表（**日历库**）`mi_macro_calendar_event_interpretation` 里 `state='ready'` 的条数；
 * - 殿（**分析库**）`agent_hall_work_log` 里 `work_key like 'interpretation:%'` 的条数。
 *
 * 三条纪律：
 * - **只报不改**：不补行、不删行、不做门禁；差一个数就记一行，让下次一眼看见。
 * - **不猜库**：两个句柄都由装配处注入，这里不按路径开库。
 * - **读不到也要说话**：表不存在/句柄坏了同样记一行 warn 带 `reason`，不静默当成 0（把「读不到」
 *   写成「0 条」会让这道自检自己变成假绿）。
 */
export const interpretationHallAuditPolicy = Object.freeze({
  interpretationTable: 'mi_macro_calendar_event_interpretation',
  workLogTable: workLogPolicy.table,
  workKeyPrefix: 'interpretation:%'
})

export type InterpretationHallAuditResult = Readonly<{
  readyCount: number
  hallCount: number
  diff: number
}>

export function auditInterpretationHall(input: Readonly<{
  calendarDatabase: DatabaseSync
  hallDatabase: DatabaseSync
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): InterpretationHallAuditResult | undefined {
  const policy = interpretationHallAuditPolicy
  const count = (database: DatabaseSync, sql: string): number | undefined => {
    try {
      const row = database.prepare(sql).get() as { n?: number } | undefined
      return typeof row?.n === 'number' ? row.n : undefined
    } catch { return undefined }
  }
  const readyCount = count(input.calendarDatabase,
    `select count(*) as n from ${policy.interpretationTable} where state = 'ready'`)
  const hallCount = count(input.hallDatabase,
    `select count(*) as n from ${policy.workLogTable} where work_key like '${policy.workKeyPrefix}'`)
  if (readyCount === undefined || hallCount === undefined) {
    // 读不到不是「0 条」：把哪一侧读不到写清，别让自检自己变成假绿。
    input.log?.('warn', 'MI_WORK_LOG_MISMATCH', {
      reason: readyCount === undefined ? 'interpretation-table-unreadable' : 'work-log-table-unreadable',
      ...(readyCount === undefined ? {} : { readyCount }),
      ...(hallCount === undefined ? {} : { hallCount })
    })
    return undefined
  }
  const diff = readyCount - hallCount
  if (diff !== 0) input.log?.('warn', 'MI_WORK_LOG_MISMATCH', { readyCount, hallCount, diff })
  return Object.freeze({ readyCount, hallCount, diff })
}
