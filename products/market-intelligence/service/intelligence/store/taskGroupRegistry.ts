import type { DatabaseSync } from 'node:sqlite'

/**
 * 任务群登记表（用户 2026-12-11 / 架构师第 1 段）：建群成功那一刻写一行，供第 2 段的 10 分钟扫描用。
 *
 * 口径（红线）：
 *  - **roomId 必须落库**：今天产品只存群名，重名/改名会把 A 群状态写到 B 群；解析不到时
 *    写 null 并记一行 `task-group-room-unknown`，绝不猜；
 *  - 群名唯一：重名插入被忽略（幂等），不许两行同名；
 *  - 状态机只认群消息 + 产品交付行，`mi_work_log` 不参与判活——这里不存任何判活结论；
 *  - 过期用 `closed_reason` 记，不设新状态枚举。
 */

export type TaskGroupMember = Readonly<{ name: string; deliverable: string }>

export type TaskGroupRow = Readonly<{
  name: string
  roomId: string | null
  createdAt: string
  deadlineAt: string | null
  members: readonly TaskGroupMember[]
  status: 'registered'
  lastActivityAt: string | null
  nudges: number
  closedReason: string | null
}>

export function createTaskGroupSchema(database: DatabaseSync): void {
  database.exec(`
    create table if not exists mi_task_groups (
      name text primary key,
      room_id text,
      created_at text not null,
      deadline_at text,
      members_json text not null,
      status text not null default 'registered',
      last_activity_at text,
      nudges integer not null default 0,
      closed_reason text
    );
    create index if not exists idx_mi_task_groups_created on mi_task_groups(created_at desc);
  `)
}

export type TaskGroupRegistry = Readonly<{
  /** 建群成功那一刻调一次：幂等（同名忽略），roomId 拿不到写 null 并记日志。 */
  register: (input: Readonly<{
    name: string
    createdAt: string
    members: readonly TaskGroupMember[]
    roomId?: string | null
    deadlineAt?: string | null
    log?: (event: string, fields?: Record<string, unknown>) => void
  }>) => boolean
  list: () => readonly TaskGroupRow[]
  /** 只读：给第 2 段扫描用；读不到返回空数组（不判断、不猜）。 */
  get: (name: string) => TaskGroupRow | null
}>

function parseMembers(raw: string): readonly TaskGroupMember[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry) => {
      const value = entry as { name?: unknown; deliverable?: unknown }
      return typeof value.name === 'string' && typeof value.deliverable === 'string'
        ? [{ name: value.name, deliverable: value.deliverable }]
        : []
    })
  } catch {
    return []
  }
}

function rowOf(row: Record<string, unknown>): TaskGroupRow {
  return {
    name: String(row.name),
    roomId: row.room_id === null || row.room_id === undefined ? null : String(row.room_id),
    createdAt: String(row.created_at),
    deadlineAt: row.deadline_at === null || row.deadline_at === undefined ? null : String(row.deadline_at),
    members: parseMembers(String(row.members_json)),
    status: 'registered',
    lastActivityAt: row.last_activity_at === null || row.last_activity_at === undefined ? null : String(row.last_activity_at),
    nudges: Number(row.nudges ?? 0),
    closedReason: row.closed_reason === null || row.closed_reason === undefined ? null : String(row.closed_reason)
  }
}

export function createTaskGroupRegistry(database: DatabaseSync): TaskGroupRegistry {
  createTaskGroupSchema(database)
  return Object.freeze({
    register(input) {
      if (input.name.trim() === '') return false
      const roomId = input.roomId === undefined || input.roomId === null || input.roomId.trim() === '' ? null : input.roomId.trim()
      if (roomId === null) input.log?.('task-group-room-unknown', { name: input.name })
      const result = database.prepare(
        `insert or ignore into mi_task_groups(name, room_id, created_at, deadline_at, members_json, status)
         values (?, ?, ?, ?, ?, 'registered')`
      ).run(input.name, roomId, input.createdAt, input.deadlineAt ?? null, JSON.stringify(input.members))
      return result.changes === 1
    },
    list() {
      return (database.prepare('select * from mi_task_groups order by created_at desc').all() as Record<string, unknown>[]).map(rowOf)
    },
    get(name) {
      const row = database.prepare('select * from mi_task_groups where name=?').get(name) as Record<string, unknown> | undefined
      return row === undefined ? null : rowOf(row)
    }
  })
}
