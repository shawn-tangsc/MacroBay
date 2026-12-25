/**
 * 博主帖「信息价值」判定库（r55 PRD §十二 / 技术设计 §4.1，2026-12-25）。
 *
 * 独立 SQLite `intelligence-monkey-post-value.sqlite`，schemaVersion 1：
 * - `monkey_post_value`：每帖一条判定（keep/drop）+ contentSig + 清理状态（none/pending/done）；
 * - `monkey_post_value_attempt`：未判失败的重试计数与退避（3 次后保持未判）；
 * - `monkey_post_value_audit`：审计/墓碑（内部只读，不上屏、不进任何读者读口）。
 *
 * 状态与 action 都是闭集；判定/审计保留 30 天、备份保留 7 天（由闸门 job 顺带清理）。
 * 打开拒更高版本；建表幂等。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { BloggerValueAttemptError, BloggerValueVerdict } from '../contracts/bloggerValueVerdict'

export const monkeyPostValueStorePolicy = Object.freeze({
  fileName: 'intelligence-monkey-post-value.sqlite',
  schemaVersion: 2
})

export type MonkeyPostValueCleanupState = 'none' | 'pending' | 'done'

export type MonkeyPostValueRecord = Readonly<{
  postKey: string
  postId: string
  verdict: BloggerValueVerdict
  contentSig: string
  judgedAt: string
  cleanupState: MonkeyPostValueCleanupState
  rawRecordId?: string
  backupRef?: string
  updatedAt: string
}>

export type MonkeyPostValueAttempt = Readonly<{
  postKey: string
  contentSig: string
  attempts: number
  lastError?: BloggerValueAttemptError
  nextAttemptAt: string
  updatedAt: string
}>

export type MonkeyPostValueAuditAction =
  | 'verdict-recorded'
  | 'verdict-replaced'
  | 'backup-written'
  | 'raw-deleted'
  | 'payload-deleted'
  | 'pipeline-derived-deleted'
  | 'lead-judgment-deleted'
  | 'handoff-lead-deleted'
  | 'metrics-deleted'
  | 'cleanup-completed'
  | 'pruned'

const AUDIT_ACTIONS: readonly MonkeyPostValueAuditAction[] = Object.freeze([
  'verdict-recorded', 'verdict-replaced', 'backup-written', 'raw-deleted', 'payload-deleted',
  'pipeline-derived-deleted', 'lead-judgment-deleted', 'handoff-lead-deleted', 'metrics-deleted', 'cleanup-completed', 'pruned'
])

export type MonkeyPostValueAuditEntry = Readonly<{
  id: number
  at: string
  postKey: string
  action: MonkeyPostValueAuditAction
  detail?: unknown
  batchId?: string
}>

export type MonkeyPostValueStore = ReturnType<typeof createMonkeyPostValueStore>

const CREATE_TABLE_SQL = `
  create table if not exists monkey_post_value (
    post_key text primary key,
    post_id text not null,
    verdict text not null check (verdict in ('keep', 'drop')),
    content_sig text not null,
    judged_at text not null,
    cleanup_state text not null check (cleanup_state in ('none', 'pending', 'done')),
    raw_record_id text,
    backup_ref text,
    updated_at text not null
  );
  create table if not exists monkey_post_value_attempt (
    post_key text primary key,
    content_sig text not null,
    attempts integer not null,
    last_error text,
    next_attempt_at text not null,
    updated_at text not null
  );
  create table if not exists monkey_post_value_audit (
    id integer primary key autoincrement,
    at text not null,
    post_key text not null,
    action text not null check (action in (
      'verdict-recorded', 'verdict-replaced', 'backup-written', 'raw-deleted', 'payload-deleted',
      'pipeline-derived-deleted', 'lead-judgment-deleted', 'handoff-lead-deleted', 'metrics-deleted', 'cleanup-completed', 'pruned'
    )),
    detail_json text,
    batch_id text
  );
  create index if not exists monkey_post_value_audit_key on monkey_post_value_audit(post_key, at);
  create index if not exists monkey_post_value_audit_at on monkey_post_value_audit(at);
`

function valueRecordOf(row: Record<string, unknown>): MonkeyPostValueRecord | undefined {
  if (typeof row.post_key !== 'string' || typeof row.post_id !== 'string' || typeof row.content_sig !== 'string') return undefined
  if (typeof row.judged_at !== 'string' || typeof row.updated_at !== 'string') return undefined
  const verdict = row.verdict === 'keep' || row.verdict === 'drop' ? row.verdict : undefined
  const cleanup = row.cleanup_state === 'none' || row.cleanup_state === 'pending' || row.cleanup_state === 'done'
    ? row.cleanup_state
    : undefined
  if (verdict === undefined || cleanup === undefined) return undefined
  return {
    postKey: row.post_key,
    postId: row.post_id,
    verdict,
    contentSig: row.content_sig,
    judgedAt: row.judged_at,
    cleanupState: cleanup,
    ...(typeof row.raw_record_id === 'string' && row.raw_record_id.length > 0 ? { rawRecordId: row.raw_record_id } : {}),
    ...(typeof row.backup_ref === 'string' && row.backup_ref.length > 0 ? { backupRef: row.backup_ref } : {}),
    updatedAt: row.updated_at
  }
}

function attemptOf(row: Record<string, unknown>): MonkeyPostValueAttempt | undefined {
  if (typeof row.post_key !== 'string' || typeof row.content_sig !== 'string') return undefined
  if (typeof row.attempts !== 'number' || typeof row.next_attempt_at !== 'string' || typeof row.updated_at !== 'string') return undefined
  const lastError = row.last_error === 'ask-failed' || row.last_error === 'unparseable' ? row.last_error : undefined
  return {
    postKey: row.post_key,
    contentSig: row.content_sig,
    attempts: row.attempts,
    ...(lastError === undefined ? {} : { lastError }),
    nextAttemptAt: row.next_attempt_at,
    updatedAt: row.updated_at
  }
}

function auditOf(row: Record<string, unknown>): MonkeyPostValueAuditEntry | undefined {
  if (typeof row.id !== 'number' || typeof row.at !== 'string' || typeof row.post_key !== 'string') return undefined
  const action = row.action as MonkeyPostValueAuditAction
  if (!AUDIT_ACTIONS.includes(action)) return undefined
  let detail: unknown
  if (typeof row.detail_json === 'string' && row.detail_json.length > 0) {
    try {
      detail = JSON.parse(row.detail_json) as unknown
    } catch {
      detail = undefined
    }
  }
  return {
    id: row.id,
    at: row.at,
    postKey: row.post_key,
    action,
    ...(detail === undefined ? {} : { detail }),
    ...(typeof row.batch_id === 'string' && row.batch_id.length > 0 ? { batchId: row.batch_id } : {})
  }
}

export function createMonkeyPostValueStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const versionRow = db.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const currentVersion = typeof versionRow?.user_version === 'number' ? versionRow.user_version : 0
  if (currentVersion > monkeyPostValueStorePolicy.schemaVersion) {
    db.close()
    throw new Error('monkey-post-value-store-schema-newer-than-supported')
  }
  db.exec(CREATE_TABLE_SQL)
  if (currentVersion === 1) {
    // v1 → v2：审计表 CHECK 需纳入 metrics-deleted（SQLite 不能改 CHECK，重建复制旧行）。
    db.exec('begin immediate')
    try {
      db.exec(`
        create table monkey_post_value_audit_v2 (
          id integer primary key autoincrement,
          at text not null,
          post_key text not null,
          action text not null check (action in (
            'verdict-recorded', 'verdict-replaced', 'backup-written', 'raw-deleted', 'payload-deleted',
            'pipeline-derived-deleted', 'lead-judgment-deleted', 'handoff-lead-deleted', 'metrics-deleted', 'cleanup-completed', 'pruned'
          )),
          detail_json text,
          batch_id text
        );
        insert into monkey_post_value_audit_v2 (id, at, post_key, action, detail_json, batch_id)
          select id, at, post_key, action, detail_json, batch_id from monkey_post_value_audit;
        drop table monkey_post_value_audit;
        alter table monkey_post_value_audit_v2 rename to monkey_post_value_audit;
        create index if not exists monkey_post_value_audit_key on monkey_post_value_audit(post_key, at);
        create index if not exists monkey_post_value_audit_at on monkey_post_value_audit(at);
      `)
      db.exec(`pragma user_version = ${monkeyPostValueStorePolicy.schemaVersion}`)
      db.exec('commit')
    } catch (error) {
      db.exec('rollback')
      throw error
    }
  } else if (currentVersion < monkeyPostValueStorePolicy.schemaVersion) {
    db.exec(`pragma user_version = ${monkeyPostValueStorePolicy.schemaVersion}`)
  }

  const getVerdict = (postKey: string): MonkeyPostValueRecord | undefined => {
    const row = db.prepare('select * from monkey_post_value where post_key = ?').get(postKey) as Record<string, unknown> | undefined
    return row === undefined ? undefined : valueRecordOf(row)
  }

  const listVerdicts = (): readonly MonkeyPostValueRecord[] => {
    const rows = db.prepare('select * from monkey_post_value order by judged_at desc, post_key asc').all() as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const record = valueRecordOf(row)
      return record === undefined ? [] : [record]
    })
  }

  const listPendingDropCleanups = (): readonly MonkeyPostValueRecord[] => {
    const rows = db.prepare(`
      select * from monkey_post_value
      where verdict = 'drop' and cleanup_state = 'pending'
      order by judged_at asc, post_key asc
    `).all() as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const record = valueRecordOf(row)
      return record === undefined ? [] : [record]
    })
  }

  const listDropVerdictsSince = (sinceIso: string): readonly MonkeyPostValueRecord[] => {
    const rows = db.prepare(`
      select * from monkey_post_value
      where verdict = 'drop' and judged_at >= ?
      order by judged_at asc, post_key asc
    `).all(sinceIso) as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const record = valueRecordOf(row)
      return record === undefined ? [] : [record]
    })
  }

  /**
   * 写判定：同 post_key 覆盖（内容变化后重判）；新判定把清理状态与 backup_ref 重置，
   * 旧备份由 7 天保留期清理。
   */
  const recordVerdict = (input: Readonly<{
    postKey: string
    postId: string
    verdict: BloggerValueVerdict
    contentSig: string
    judgedAt: string
    rawRecordId?: string
    cleanupState: MonkeyPostValueCleanupState
    now: string
  }>): MonkeyPostValueRecord => {
    db.prepare(`
      insert into monkey_post_value
        (post_key, post_id, verdict, content_sig, judged_at, cleanup_state, raw_record_id, backup_ref, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, null, ?)
      on conflict(post_key) do update set
        post_id = excluded.post_id,
        verdict = excluded.verdict,
        content_sig = excluded.content_sig,
        judged_at = excluded.judged_at,
        cleanup_state = excluded.cleanup_state,
        raw_record_id = excluded.raw_record_id,
        backup_ref = null,
        updated_at = excluded.updated_at
    `).run(
      input.postKey,
      input.postId,
      input.verdict,
      input.contentSig,
      input.judgedAt,
      input.cleanupState,
      input.rawRecordId ?? null,
      input.now
    )
    return getVerdict(input.postKey) ?? { ...input, updatedAt: input.now }
  }

  const setCleanupState = (postKey: string, cleanupState: MonkeyPostValueCleanupState, now: string): void => {
    db.prepare('update monkey_post_value set cleanup_state = ?, updated_at = ? where post_key = ?').run(cleanupState, now, postKey)
  }

  const setBackupRef = (postKey: string, backupRef: string, now: string): void => {
    db.prepare('update monkey_post_value set backup_ref = ?, updated_at = ? where post_key = ?').run(backupRef, now, postKey)
  }

  /** 判定行改记当前 rawRecordId（drop 帖被重新采集后，清理按当前 id 删并把判定行对齐）。 */
  const setRawRecordId = (postKey: string, rawRecordId: string, now: string): void => {
    db.prepare('update monkey_post_value set raw_record_id = ?, updated_at = ? where post_key = ?').run(rawRecordId, now, postKey)
  }

  const getAttempt = (postKey: string): MonkeyPostValueAttempt | undefined => {
    const row = db.prepare('select * from monkey_post_value_attempt where post_key = ?').get(postKey) as Record<string, unknown> | undefined
    return row === undefined ? undefined : attemptOf(row)
  }

  const recordAttempt = (input: Readonly<{
    postKey: string
    contentSig: string
    attempts: number
    lastError?: BloggerValueAttemptError
    nextAttemptAt: string
    now: string
  }>): void => {
    db.prepare(`
      insert into monkey_post_value_attempt
        (post_key, content_sig, attempts, last_error, next_attempt_at, updated_at)
      values (?, ?, ?, ?, ?, ?)
      on conflict(post_key) do update set
        content_sig = excluded.content_sig,
        attempts = excluded.attempts,
        last_error = excluded.last_error,
        next_attempt_at = excluded.next_attempt_at,
        updated_at = excluded.updated_at
    `).run(
      input.postKey,
      input.contentSig,
      input.attempts,
      input.lastError ?? null,
      input.nextAttemptAt,
      input.now
    )
  }

  const clearAttempt = (postKey: string): void => {
    db.prepare('delete from monkey_post_value_attempt where post_key = ?').run(postKey)
  }

  const appendAudit = (input: Readonly<{
    at: string
    postKey: string
    action: MonkeyPostValueAuditAction
    detail?: unknown
    batchId?: string
  }>): void => {
    db.prepare(`
      insert into monkey_post_value_audit (at, post_key, action, detail_json, batch_id)
      values (?, ?, ?, ?, ?)
    `).run(
      input.at,
      input.postKey,
      input.action,
      input.detail === undefined ? null : JSON.stringify(input.detail),
      input.batchId ?? null
    )
  }

  const listAudit = (input: Readonly<{
    postKey?: string
    action?: MonkeyPostValueAuditAction
    since?: string
  }> = {}): readonly MonkeyPostValueAuditEntry[] => {
    const clauses: string[] = []
    const params: string[] = []
    if (input.postKey !== undefined) { clauses.push('post_key = ?'); params.push(input.postKey) }
    if (input.action !== undefined) { clauses.push('action = ?'); params.push(input.action) }
    if (input.since !== undefined) { clauses.push('at >= ?'); params.push(input.since) }
    const where = clauses.length === 0 ? '' : `where ${clauses.join(' and ')}`
    const rows = db.prepare(`select * from monkey_post_value_audit ${where} order by id asc`).all(...params) as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const entry = auditOf(row)
      return entry === undefined ? [] : [entry]
    })
  }

  /** 保留期清理：判定/尝试/审计按 cutoff；`drop` 仍在 pending 的判定永不清理（清理必须先完成）。 */
  const pruneOlderThan = (cutoffIso: string): Readonly<{ verdicts: number; attempts: number; audits: number }> => {
    const verdicts = db.prepare(`
      delete from monkey_post_value
      where judged_at < ? and not (verdict = 'drop' and cleanup_state = 'pending')
    `).run(cutoffIso).changes
    const attempts = db.prepare('delete from monkey_post_value_attempt where updated_at < ?').run(cutoffIso).changes
    const audits = db.prepare('delete from monkey_post_value_audit where at < ?').run(cutoffIso).changes
    return { verdicts: Number(verdicts), attempts: Number(attempts), audits: Number(audits) }
  }

  return {
    getVerdict,
    listVerdicts,
    listPendingDropCleanups,
    listDropVerdictsSince,
    recordVerdict,
    setCleanupState,
    setBackupRef,
    setRawRecordId,
    getAttempt,
    recordAttempt,
    clearAttempt,
    appendAudit,
    listAudit,
    pruneOlderThan
  }
}

/** 打开失败不拖垮整个情报运行时：留一行具名日志并返回 undefined（读口据此报 unavailable）。 */
export function createMonkeyPostValueStoreOrUndefined(
  filePath: string,
  log?: (level: 'info' | 'warn' | 'error', message: string, fields?: Readonly<Record<string, unknown>>) => void
): MonkeyPostValueStore | undefined {
  try {
    return createMonkeyPostValueStore(filePath)
  } catch (error) {
    log?.('warn', 'monkey-post-value-store-open-failed', {
      marker: 'mi.blogger-value',
      error: error instanceof Error ? error.message.slice(0, 200) : 'Error'
    })
    return undefined
  }
}
