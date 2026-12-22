import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy, type WorkLogStatus } from '../contracts/workLog'

/** 平台工作记录表的写点只读辅助：revision、同状态去重与对象继承，都只有这一处 SQL。 */
export function nextWorkLogRevision(database: DatabaseSync, workKey: string): number {
  const row = database
    .prepare(`select coalesce(max(revision), 0) as revision from ${workLogPolicy.table} where work_key=?`)
    .get(workKey) as Record<string, unknown> | undefined
  return Number(row?.revision ?? 0) + 1
}

export function hasWorkLogStatus(database: DatabaseSync, workKey: string, status: WorkLogStatus): boolean {
  return database
    .prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and status=? limit 1`)
    .get(workKey, status) !== undefined
}

export function inheritedWorkLogObjectOf(database: DatabaseSync, workKey: string): string | undefined {
  const row = database
    .prepare(`select title_params_json from ${workLogPolicy.table}
      where work_key = ? and title_params_json like '%"object"%' order by seq asc limit 1`)
    .get(workKey) as Record<string, unknown> | undefined
  const raw = row?.title_params_json
  if (typeof raw !== 'string') return undefined
  try {
    const parsed = JSON.parse(raw) as { object?: unknown }
    return typeof parsed.object === 'string' && parsed.object.trim() !== '' ? parsed.object.trim() : undefined
  } catch {
    return undefined
  }
}
