import type { DatabaseSync } from 'node:sqlite'

import { WORK_LOG_ANALYSIS_SUMMARY_KEY } from '../contracts/workLog'
import { AGENT_HALL_WORK_LOG_TABLE, insertWorkLogRow } from './workLogStore'

/**
 * 用例夹具：把一个已完成的结论摘要种成工作记录行（S5 §9.5 的新落点）。
 *
 * 只给用例用：不参与生产装配，不替代迁移建表。表已由迁移建好时直接插；用例自己搭的最小库
 * 没有这张表时补一张同列的最小表（不带 CHECK——夹具不替名册回答可写性）。
 */
const MINIMAL_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ${AGENT_HALL_WORK_LOG_TABLE} (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    work_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    schema_version INTEGER NOT NULL,
    payload_schema_version INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    event_kind TEXT NOT NULL,
    status TEXT NOT NULL,
    actor_key TEXT NOT NULL DEFAULT '',
    module_id TEXT,
    trigger_rule_id TEXT,
    title_key TEXT NOT NULL,
    title_params_json TEXT NOT NULL DEFAULT '{}',
    detail_ref_json TEXT NOT NULL DEFAULT '{}',
    payload_json TEXT NOT NULL DEFAULT '{}',
    handoff_to TEXT,
    accepted_from TEXT,
    parent_revision INTEGER,
    reason_key TEXT,
    run_id TEXT,
    event_group_id TEXT,
    conclusion_version INTEGER
  )
`

export function seedConclusionWorkLogRow(
  database: DatabaseSync,
  input: Readonly<{
    runId: string
    summary: Readonly<Record<string, unknown>>
    occurredAt?: string
    revision?: number
    actorKey?: string
    eventKind?: string
    status?: string
  }>
): void {
  database.exec(MINIMAL_TABLE_SQL)
  const occurredAt = input.occurredAt ?? '2026-12-11T00:00:00.000Z'
  insertWorkLogRow(database, {
    workKey: `run:${input.runId}`,
    revision: input.revision ?? 1,
    actorKey: input.actorKey ?? 'chief',
    occurredAt,
    recordedAt: occurredAt,
    eventKind: input.eventKind ?? 'work',
    status: input.status ?? 'succeeded',
    titleKey: 'title',
    payloadSchemaVersion: 1,
    detailRef: { runId: input.runId },
    payload: { [WORK_LOG_ANALYSIS_SUMMARY_KEY]: input.summary }
  })
}
