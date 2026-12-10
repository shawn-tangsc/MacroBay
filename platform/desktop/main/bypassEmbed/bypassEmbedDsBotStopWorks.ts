import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { openSqliteDatabase } from '../../../storage/sqlite/openSqliteDatabase'

/**
 * 重置某个角色之前，先把**以它为目标的、未终态的 work** 停干净（2026-12-10）。
 *
 * 为什么：重置会把这只 bot 的会话换掉（改名 + 新建），但已经派给它的活还挂在旧会话上；
 * 等它答完，结果投递时解析不到会话 → 静默归档，交办人永远收不到（今天的丢件那一整类）。
 * 根因修法不是「事后重绑」，而是**重置前不许有在办的活**。
 *
 * 三条边界（Chief 2026-12-10）：
 *  - 只停「以这只 bot 为目标」且**未终态**的 work（queued / running / waiting / paused）；
 *  - 每停一条留 `role-reset-cancelled-work { roleId, workId, caller }`；
 *  - **停活失败就中止这次重置**：宁可这角色晚一次，也不许留下死地址。
 *
 * 本模块只读 coordination 库、只调 `cancel-work`，不动任何会话内容。
 */
export type TargetedWork = Readonly<{
  workId: string
  workRef: string | null
  callerBotId: string | null
  status: string
}>

const ACTIVE_STATUSES = ['queued', 'running', 'waiting', 'paused']

type Reader = { prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] } }

/** 以 `botId` 为目标、还在跑的 work。只读。 */
export function readActiveWorksForBot(database: Reader, botId: string): TargetedWork[] {
  const rows = database
    .prepare(`select w.work_id as workId, w.work_ref as workRef, c.caller_bot_id as callerBotId, w.status as status
              from works w
              left join calls c on c.child_work_id = w.work_id and c.status = 'open'
              where w.bot_id = ? and w.status in (${ACTIVE_STATUSES.map(() => '?').join(',')})
              order by w.created_at asc`)
    .all(botId, ...ACTIVE_STATUSES) as Array<{
      workId?: unknown; workRef?: unknown; callerBotId?: unknown; status?: unknown
    }>
  return rows.map((row) => ({
    workId: String(row.workId ?? ''),
    workRef: typeof row.workRef === 'string' ? row.workRef : null,
    callerBotId: typeof row.callerBotId === 'string' ? row.callerBotId : null,
    status: String(row.status ?? '')
  }))
}

export type StopWorksOutcome =
  | { ok: true; cancelled: readonly TargetedWork[] }
  | { ok: false; cancelled: readonly TargetedWork[]; failed: { workId: string; detail: string } }

/**
 * 停干净：逐条 `cancel-work`；任一失败就停手并把已停的与失败的那条一起交回。
 * `cancel` 返回 false / 抛错都算失败（失败闭集由调用方翻成人话）。
 */
export async function stopActiveWorksBeforeReset(input: {
  databasePath: string
  botId: string
  cancel: (workId: string) => Promise<boolean>
  roleId: string
  log: (event: string, fields?: Record<string, unknown>) => void
}): Promise<StopWorksOutcome> {
  const path = input.databasePath
  if (!existsSync(path)) return { ok: true, cancelled: [] }
  let database
  try {
    database = openSqliteDatabase(path, { readOnly: true })
  } catch (error) {
    // 读不到库就没法证明「没有在办的活」：这一档必须中止重置，不能猜。
    return { ok: false, cancelled: [], failed: { workId: '', detail: error instanceof Error ? error.message : String(error) } }
  }
  let works: TargetedWork[]
  try {
    works = readActiveWorksForBot(database as never, input.botId)
  } catch (error) {
    database.close()
    return { ok: false, cancelled: [], failed: { workId: '', detail: error instanceof Error ? error.message : String(error) } }
  }
  database.close()

  const cancelled: TargetedWork[] = []
  for (const work of works) {
    let ok = false
    try {
      ok = await input.cancel(work.workId)
    } catch (error) {
      ok = false
      input.log('role-reset-cancel-failed', {
        roleId: input.roleId, workId: work.workId, detail: error instanceof Error ? error.message : String(error)
      })
    }
    if (!ok) {
      input.log('role-reset-cancel-failed', { roleId: input.roleId, workId: work.workId, detail: 'cancel-work refused' })
      return { ok: false, cancelled, failed: { workId: work.workId, detail: 'cancel-work refused' } }
    }
    cancelled.push(work)
    input.log('role-reset-cancelled-work', {
      roleId: input.roleId,
      workId: work.workId,
      ...(work.workRef === null ? {} : { workRef: work.workRef }),
      caller: work.callerBotId ?? 'unknown'
    })
  }
  return { ok: true, cancelled }
}

/** coordination 库的路径（旁路自己的那一本），不硬编码用户目录。 */
export function coordinationDatabasePath(dshHome: string): string {
  return join(dshHome, 'bot', 'coordination.sqlite')
}
