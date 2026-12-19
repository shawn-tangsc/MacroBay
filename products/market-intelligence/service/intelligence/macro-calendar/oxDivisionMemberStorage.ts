import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import {
  createOxDivisionMember, oxDivisionMemberStatuses, type OxDivisionMember
} from '@capabilities/event-watch/browser'
import type { OxDivisionMemberStorage } from './oxDivisionMemberStore'

/**
 * 小弟名单的**落盘**（用户 2026-12-10：小弟实体要活过重启）。
 *
 * 两件事只在这里做：
 * 1. **读回时逐条校验**：状态必须是闭集、必填字段必须非空，坏行丢掉而不是把整份名单读成空——
 *    但**读失败（文件损坏、权限）仍然抛**，由 IPC 回 `unavailable`：读者看到「读取失败」，
 *    而不是「还没有小弟」（用户口径：「没有」与「拿不到」必须分开）。
 * 2. **原子写**：走平台 `writeJsonFileAtomically`（临时文件 + rename），写到一半断电不会留下
 *    半份名单——那正是「页面一直读不到」的典型成因。
 */
export function reviveOxDivisionMembers(raw: unknown): readonly OxDivisionMember[] {
  if (!Array.isArray(raw)) return []
  const out: OxDivisionMember[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const text = (field: string): string | undefined =>
      typeof row[field] === 'string' && (row[field] as string).trim() !== '' ? row[field] as string : undefined
    const memberId = text('memberId')
    const name = text('name')
    const duty = text('duty')
    const createdAt = text('createdAt')
    if (memberId === undefined || name === undefined || duty === undefined || createdAt === undefined) continue
    const status = typeof row.status === 'string' && (oxDivisionMemberStatuses as readonly string[]).includes(row.status)
      ? row.status as OxDivisionMember['status'] : 'idle'
    const attempts = typeof row.attempts === 'number' && Number.isInteger(row.attempts) && row.attempts >= 0
      ? row.attempts : 0
    const params = row.lastActionParams
    const lastActionParams = params !== null && typeof params === 'object' && !Array.isArray(params)
      ? Object.freeze(Object.fromEntries(Object.entries(params as Record<string, unknown>)
        .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
        .map(([key, value]) => [key, value as string | number])))
      : undefined
    try {
      out.push(createOxDivisionMember({
        memberId, name, duty, createdAt, status, attempts,
        ...(text('taskKey') === undefined ? {} : { taskKey: text('taskKey')! }),
        ...(text('nextAttemptAt') === undefined ? {} : { nextAttemptAt: text('nextAttemptAt')! }),
        ...(text('lastActionAt') === undefined ? {} : { lastActionAt: text('lastActionAt')! }),
        ...(text('lastActionKey') === undefined ? {} : { lastActionKey: text('lastActionKey')! }),
        ...(lastActionParams === undefined ? {} : { lastActionParams }),
        ...(text('archivedAt') === undefined ? {} : { archivedAt: text('archivedAt')! })
      }))
    } catch {
      // 这一条坏了：丢掉这一条，别把整份名单读成「没有」。
      continue
    }
  }
  return Object.freeze(out)
}

export function createOxDivisionMemberFileStorage(filePath: string): OxDivisionMemberStorage {
  const file = createJsonFileStorage<unknown>(filePath, [])
  return Object.freeze({
    readAll: async () => reviveOxDivisionMembers(await file.read()),
    writeAll: async (members: readonly OxDivisionMember[]) => file.write(members)
  })
}
