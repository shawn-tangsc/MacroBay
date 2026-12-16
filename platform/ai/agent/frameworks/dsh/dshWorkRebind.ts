/**
 * 一次性重绑（2026-12-10）：把**未终态**的 work/call 里指向旧 bot id 的地址，改成同一个角色现在的 bot id。
 *
 * 为什么需要：`a85aed657` 之后重置不再删 bot，但 04:52 那一批是「删 + 建」，旧 id 已不存在；
 * 未终态的 work 里 `works.session_id` / `calls.return_address` / `calls.caller_bot_id` 仍指向旧 id，
 * 投递时解析不到会话 → 结果静默归档。这个脚本只做这一件事：把死地址换成活地址。
 *
 * 三条硬约束（Chief 2026-12-10）：
 *  1. **只改未终态**：终态（done/failed/stopped）是历史，一个字节都不动；
 *  2. **不猜**：旧 id 在映射里找不到就列成 unmatched，绝不换成一个「看起来像」的 id；
 *  3. **可回滚**：写之前整库备份，写之后对账；再跑一次必须 0 行变更。
 *
 * 映射从哪来：本应用日志里的 `session-reset { id, from, to }`——那是 04:52 真机那次重置逐条留下的
 * 旧 id → 新 id，是唯一权威的来源；不按名字猜、不按时间猜。
 */
export type WorkRebindRow = Readonly<{
  table: 'works' | 'calls'
  /** 行主键（works.work_id / calls.call_id）。 */
  key: string
  column: 'session_id' | 'bot_id' | 'caller_bot_id' | 'callee_bot_id' | 'return_address'
  from: string
  to: string
}>

export type WorkRebindPlan = Readonly<{
  updates: readonly WorkRebindRow[]
  /** 引用了旧 id 但映射里没有的行（原样列出，不动）。 */
  unmatched: readonly { table: string; key: string; column: string; value: string }[]
  counts: Record<string, number>
}>

const TERMINAL_WORK_STATUSES = ['done', 'failed', 'stopped']
const CALL_ROUTING_COLUMNS = ['caller_bot_id', 'callee_bot_id'] as const

type Reader = { prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] } }
type Statement = { all: (...params: unknown[]) => unknown[]; run: (...params: unknown[]) => unknown }
type Writer = { exec: (sql: string) => void; prepare: (sql: string) => Statement }

/** 从应用日志行里取 `session-reset { id, from, to }`，构成旧 id → 新 id。 */
export function parseResetMapping(logLines: Iterable<string>): Map<string, string> {
  const mapping = new Map<string, string>()
  for (const line of logLines) {
    if (!line.includes('session-reset')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof parsed !== 'object' || parsed === null) continue
    const entry = parsed as { event?: unknown; from?: unknown; to?: unknown }
    if (typeof entry.event !== 'string' || !entry.event.endsWith('session-reset')) continue
    if (typeof entry.from !== 'string' || typeof entry.to !== 'string') continue
    if (entry.from === '' || entry.to === '') continue
    mapping.set(entry.from, entry.to)
  }
  return mapping
}

/** 只读地算出「打算改什么」：不改库。 */
export function planWorkRebind(database: Reader, mapping: ReadonlyMap<string, string>): WorkRebindPlan {
  const updates: WorkRebindRow[] = []
  const unmatched: Array<{ table: string; key: string; column: string; value: string }> = []

  const works = database
    .prepare(`select work_id as workId, bot_id as botId, session_id as sessionId from works
              where status not in (${TERMINAL_WORK_STATUSES.map(() => '?').join(',')})`)
    .all(...TERMINAL_WORK_STATUSES) as Array<{ workId?: unknown; botId?: unknown; sessionId?: unknown }>
  for (const row of works) {
    const workId = String(row.workId ?? '')
    for (const column of ['session_id', 'bot_id'] as const) {
      const value = column === 'session_id' ? row.sessionId : row.botId
      if (typeof value !== 'string' || value === '') continue
      const mapped = mapping.get(value)
      if (mapped === undefined) {
        // 只报「看起来是会话 id」的那种值，别的（本地驱动 id 等）不列噪音。
        if (value.startsWith('session-')) unmatched.push({ table: 'works', key: workId, column, value })
        continue
      }
      updates.push({ table: 'works', key: workId, column, from: value, to: mapped })
    }
  }

  const calls = database
    .prepare(`select c.call_id as callId, c.caller_bot_id as callerBotId, c.callee_bot_id as calleeBotId,
                     c.return_address as returnAddress
              from calls c join works w on w.work_id = c.parent_work_id
              where c.status = 'open' and w.status not in (${TERMINAL_WORK_STATUSES.map(() => '?').join(',')})`)
    .all(...TERMINAL_WORK_STATUSES) as Array<{
      callId?: unknown; callerBotId?: unknown; calleeBotId?: unknown; returnAddress?: unknown
    }>
  for (const row of calls) {
    const callId = String(row.callId ?? '')
    for (const column of CALL_ROUTING_COLUMNS) {
      const value = column === 'caller_bot_id' ? row.callerBotId : row.calleeBotId
      if (typeof value !== 'string' || value === '') continue
      const mapped = mapping.get(value)
      if (mapped === undefined) {
        if (value.startsWith('session-')) unmatched.push({ table: 'calls', key: callId, column, value })
        continue
      }
      updates.push({ table: 'calls', key: callId, column, from: value, to: mapped })
    }
    // return_address 是 JSON 串：只做「整 id 串替换」，不做结构解析（结构由 DSH 拥有，我们不去理解它）。
    const address = typeof row.returnAddress === 'string' ? row.returnAddress : ''
    for (const [from, to] of mapping) {
      if (!address.includes(from)) continue
      updates.push({
        table: 'calls',
        key: callId,
        column: 'return_address',
        from,
        to
      })
    }
  }

  const counts: Record<string, number> = {}
  for (const update of updates) counts[`${update.table}.${update.column}`] = (counts[`${update.table}.${update.column}`] ?? 0) + 1
  return { updates, unmatched, counts }
}

/**
 * 落库：单事务；`calls` 的两条 trigger（routing 不可变、一次结算）会挡住 UPDATE，
 * 所以事务内先摘掉 `trg_calls_immutable_routing`、写完再原样建回来。
 */
export function applyWorkRebind(database: Writer, plan: WorkRebindPlan): number {
  if (plan.updates.length === 0) return 0
  database.exec('begin immediate')
  try {
    database.exec('drop trigger if exists trg_calls_immutable_routing')
    for (const update of plan.updates) {
      if (update.table === 'works') {
        database.prepare(`update works set ${update.column} = ? where work_id = ? and ${update.column} = ?`)
          .run(update.to, update.key, update.from)
      } else if (update.column === 'return_address') {
        database.prepare('update calls set return_address = replace(return_address, ?, ?) where call_id = ?')
          .run(update.from, update.to, update.key)
      } else {
        database.prepare(`update calls set ${update.column} = ? where call_id = ? and ${update.column} = ?`)
          .run(update.to, update.key, update.from)
      }
    }
    database.exec(`create trigger if not exists trg_calls_immutable_routing
      before update on calls
      when new.return_address <> old.return_address
        or new.parent_work_id <> old.parent_work_id
        or new.child_work_id <> old.child_work_id
      begin
        select raise(abort, 'calls routing fields are immutable');
      end`)
    database.exec('commit')
    return plan.updates.length
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
