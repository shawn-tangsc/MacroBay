import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

/**
 * 崩溃收口的候选行：早于启动时刻、且**每条链最新一版仍是 running** 的行。
 *
 * 必须先把 `work_key` 折叠到 `max(seq)` 再判 `status='running'`：否则一条链历史上出现过的
 * running 行会在每次重启时被反复补记（2026-12-18：重启后 600+ 近似终态行，把真实终态顶掉）。
 * 一行返回一条链，并带出最新 running 行的 `titleParams` 与 `detailRef` 供补记沿用。
 */
export type RunningChainRow = Readonly<{
  workKey: string
  actorId: string
  revision: number
  recordedAt: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  detailRef?: Readonly<Record<string, unknown>>
}>

export function readRunningChainsBefore(database: DatabaseSync, bootAt: string): readonly RunningChainRow[] {
  const rows = database
    .prepare(
      `select w.work_key as workKey, w.actor_key as actorId, w.revision,
              w.recorded_at as recordedAt, w.title_key as titleKey,
              w.title_params_json as titleParamsJson, w.detail_ref_json as detailRefJson
         from ${workLogPolicy.table} w
         join (
           select work_key, max(seq) as max_seq
             from ${workLogPolicy.table}
            group by work_key
         ) latest on latest.work_key = w.work_key and latest.max_seq = w.seq
        where w.status = 'running' and w.recorded_at < ?
        order by w.seq asc`
    )
    .all(bootAt) as Array<{
      workKey: string
      actorId: string
      revision: number
      recordedAt: string
      titleKey: string
      titleParamsJson: string
      detailRefJson: string
    }>
  return rows.map((row) => {
    const titleParams = parsedTitleParams(row.titleParamsJson)
    const detailRef = parsedDetailRef(row.detailRefJson)
    return {
      workKey: row.workKey,
      actorId: row.actorId,
      revision: row.revision,
      recordedAt: row.recordedAt,
      titleKey: row.titleKey,
      ...(titleParams === undefined ? {} : { titleParams }),
      ...(detailRef === undefined ? {} : { detailRef })
    }
  })
}

function parsedTitleParams(raw: unknown): Readonly<Record<string, string | number | boolean | null>> | undefined {
  const value = parseJsonObject(raw)
  return value === undefined ? undefined : value as Readonly<Record<string, string | number | boolean | null>>
}

function parsedDetailRef(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  return parseJsonObject(raw)
}

function parseJsonObject(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  try {
    const value = JSON.parse(raw) as unknown
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Readonly<Record<string, unknown>>
      : undefined
  } catch {
    return undefined
  }
}
