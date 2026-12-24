import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { migrateAnalysisSchema } from './migration'
import { fromRun } from './records'
import { recordRunAuthor } from './runAuthor'
import { ensureRunColumns } from './columns'

function databaseWithRun(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  migrateAnalysisSchema(database, 8)
  database.exec('pragma foreign_keys = off')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'run-1', 1, 'group-1', 'snapshot-1', 'hash-1', 'initial', 'manual.refresh', 'key-1', 'queued', 1,
    'v1', 'v1', 'v1', 3, '2026-12-25T00:00:00.000Z')
  return database
}

describe('运行行记下换段后的新 part sessionId', () => {
  it('recordRunAuthor 同时写 author_bot_id 与 author_session_id，后续调用不覆盖首值', () => {
    const database = databaseWithRun()
    expect(recordRunAuthor(database, 'run-1', 'session-capital', 'session-fresh')).toBe(true)
    const row = database.prepare('select author_bot_id, author_session_id from mi_analysis_runs where id=?').get('run-1') as Record<string, unknown>
    expect(row.author_bot_id).toBe('session-capital')
    expect(row.author_session_id).toBe('session-fresh')

    recordRunAuthor(database, 'run-1', 'session-other', 'session-later')
    const again = database.prepare('select author_bot_id, author_session_id from mi_analysis_runs where id=?').get('run-1') as Record<string, unknown>
    expect(again.author_bot_id).toBe('session-capital')
    expect(again.author_session_id).toBe('session-fresh')
    database.close()
  })

  it('fromRun 读回 authorSessionId；旧行没换段时为 null', () => {
    const database = databaseWithRun()
    const before = fromRun(database.prepare('select * from mi_analysis_runs where id=?').get('run-1') as Record<string, unknown>)
    expect(before.authorSessionId).toBeNull()
    recordRunAuthor(database, 'run-1', 'session-capital', 'session-fresh')
    const after = fromRun(database.prepare('select * from mi_analysis_runs where id=?').get('run-1') as Record<string, unknown>)
    expect(after.authorSessionId).toBe('session-fresh')
    database.close()
  })

  it('旧库没有 author_session_id 列：ensureRunColumns 补列，旧行读回 null（不编造）', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text primary key, author_bot_id text, trigger_key text)')
    database.prepare('insert into mi_analysis_runs (id, author_bot_id) values (?,?)').run('old-run', 'session-old')
    ensureRunColumns(database)
    const columns = (database.prepare('pragma table_info(mi_analysis_runs)').all() as Array<{ name: unknown }>).map(row => String(row.name))
    expect(columns).toContain('author_session_id')
    const row = database.prepare('select author_session_id from mi_analysis_runs where id=?').get('old-run') as Record<string, unknown>
    expect(row.author_session_id).toBeNull()
    database.close()
  })
})
