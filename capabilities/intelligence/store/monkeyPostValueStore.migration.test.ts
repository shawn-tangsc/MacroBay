import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createMonkeyPostValueStore } from './monkeyPostValueStore'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function v1Database(): string {
  const dir = mkdtempSync(join(tmpdir(), 'monkey-post-value-v1-'))
  dirs.push(dir)
  const path = join(dir, 'intelligence-monkey-post-value.sqlite')
  const db = openSqliteDatabase(path)
  db.exec(`
    create table monkey_post_value (
      post_key text primary key, post_id text not null, verdict text not null check (verdict in ('keep', 'drop')),
      content_sig text not null, judged_at text not null,
      cleanup_state text not null check (cleanup_state in ('none', 'pending', 'done')),
      raw_record_id text, backup_ref text, updated_at text not null
    );
    create table monkey_post_value_attempt (
      post_key text primary key, content_sig text not null, attempts integer not null,
      last_error text, next_attempt_at text not null, updated_at text not null
    );
    create table monkey_post_value_audit (
      id integer primary key autoincrement, at text not null, post_key text not null,
      action text not null check (action in (
        'verdict-recorded', 'verdict-replaced', 'backup-written', 'raw-deleted', 'payload-deleted',
        'pipeline-derived-deleted', 'lead-judgment-deleted', 'handoff-lead-deleted', 'cleanup-completed', 'pruned'
      )),
      detail_json text, batch_id text
    );
    create index monkey_post_value_audit_key on monkey_post_value_audit(post_key, at);
    insert into monkey_post_value_audit (at, post_key, action, detail_json, batch_id)
      values ('2026-12-24T00:00:00.000Z', 'x-post:1', 'verdict-recorded', '{"verdict":"drop"}', 'batch-old');
    insert into monkey_post_value (post_key, post_id, verdict, content_sig, judged_at, cleanup_state, updated_at)
      values ('x-post:1', '1', 'drop', 'sig', '2026-12-24T00:00:00.000Z', 'none', '2026-12-24T00:00:00.000Z');
    pragma user_version = 1;
  `)
  db.close()
  return path
}

describe('monkeyPostValueStore schema 1 → 2 迁移', () => {
  it('keeps old audit rows, allows metrics-deleted, bumps user_version, and reopens idempotently', () => {
    const path = v1Database()
    const store = createMonkeyPostValueStore(path)
    expect(store.listAudit({}).map((entry) => entry.action)).toEqual(['verdict-recorded'])
    expect(store.getVerdict('x-post:1')?.verdict).toBe('drop')
    store.appendAudit({
      at: '2026-12-25T00:00:00.000Z', postKey: 'x-post:1', action: 'metrics-deleted',
      detail: { samples: 2, latest: 1 }, batchId: 'batch-new'
    })
    expect(store.listAudit({ postKey: 'x-post:1' }).map((entry) => entry.action)).toEqual([
      'verdict-recorded', 'metrics-deleted'
    ])
    const db = openSqliteDatabase(path, { readOnly: true })
    expect((db.prepare('pragma user_version').get() as { user_version?: number }).user_version).toBe(2)
    db.close()

    const reopened = createMonkeyPostValueStore(path)
    expect(reopened.listAudit({ postKey: 'x-post:1' }).map((entry) => entry.action)).toEqual([
      'verdict-recorded', 'metrics-deleted'
    ])
    expect(reopened.getVerdict('x-post:1')?.verdict).toBe('drop')
  })
})
