import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createMonkeyPostValueStore, monkeyPostValueStorePolicy } from './monkeyPostValueStore'

const NOW = '2026-12-25T00:00:00.000Z'

describe('博主帖信息价值判定库', () => {
  it('keep/drop 判定读写：状态闭集、rawRecordId/backupRef 往返、按 post_key 唯一', () => {
    const store = createMonkeyPostValueStore(':memory:')
    expect(store.getVerdict('x-post:p1')).toBeUndefined()
    store.recordVerdict({
      postKey: 'x-post:p1', postId: 'p1', verdict: 'keep', contentSig: 'sig-1',
      judgedAt: NOW, rawRecordId: 'raw-1', cleanupState: 'none', now: NOW
    })
    expect(store.getVerdict('x-post:p1')).toEqual({
      postKey: 'x-post:p1', postId: 'p1', verdict: 'keep', contentSig: 'sig-1',
      judgedAt: NOW, cleanupState: 'none', rawRecordId: 'raw-1', updatedAt: NOW
    })
    store.recordVerdict({
      postKey: 'x-post:p2', postId: 'p2', verdict: 'drop', contentSig: 'sig-2',
      judgedAt: NOW, rawRecordId: 'raw-2', cleanupState: 'pending', now: NOW
    })
    expect(store.listVerdicts()).toHaveLength(2)
    expect(store.listPendingDropCleanups().map((row) => row.postKey)).toEqual(['x-post:p2'])
    expect(store.listDropVerdictsSince('2026-12-24T00:00:00.000Z').map((row) => row.postKey)).toEqual(['x-post:p2'])
  })

  it('同 post_key 重判覆盖并重置清理状态/backup_ref（内容变化后旧备份不再指向）', () => {
    const store = createMonkeyPostValueStore(':memory:')
    store.recordVerdict({
      postKey: 'x-post:p1', postId: 'p1', verdict: 'drop', contentSig: 'old-sig',
      judgedAt: NOW, rawRecordId: 'raw-1', cleanupState: 'pending', now: NOW
    })
    store.setBackupRef('x-post:p1', 'backups/blogger-value-purge/b1/p1.json', NOW)
    expect(store.getVerdict('x-post:p1')?.backupRef).toBe('backups/blogger-value-purge/b1/p1.json')
    store.recordVerdict({
      postKey: 'x-post:p1', postId: 'p1', verdict: 'keep', contentSig: 'new-sig',
      judgedAt: '2026-12-25T01:00:00.000Z', rawRecordId: 'raw-1', cleanupState: 'none', now: '2026-12-25T01:00:00.000Z'
    })
    expect(store.getVerdict('x-post:p1')).toMatchObject({ verdict: 'keep', contentSig: 'new-sig', cleanupState: 'none' })
    expect(store.getVerdict('x-post:p1')?.backupRef).toBeUndefined()
    expect(store.listPendingDropCleanups()).toEqual([])
  })

  it('尝试表：记录/读取/清除；错误类闭集', () => {
    const store = createMonkeyPostValueStore(':memory:')
    store.recordAttempt({
      postKey: 'x-post:p1', contentSig: 'sig', attempts: 1, lastError: 'ask-failed',
      nextAttemptAt: '2026-12-25T00:05:00.000Z', now: NOW
    })
    expect(store.getAttempt('x-post:p1')).toEqual({
      postKey: 'x-post:p1', contentSig: 'sig', attempts: 1, lastError: 'ask-failed',
      nextAttemptAt: '2026-12-25T00:05:00.000Z', updatedAt: NOW
    })
    store.recordAttempt({
      postKey: 'x-post:p1', contentSig: 'sig', attempts: 2, lastError: 'unparseable',
      nextAttemptAt: '2026-12-25T00:15:00.000Z', now: NOW
    })
    expect(store.getAttempt('x-post:p1')?.attempts).toBe(2)
    store.clearAttempt('x-post:p1')
    expect(store.getAttempt('x-post:p1')).toBeUndefined()
  })

  it('审计：按 postKey/action/since 读；action 闭集（未知动作写不进去）', () => {
    const store = createMonkeyPostValueStore(':memory:')
    store.appendAudit({ at: NOW, postKey: 'x-post:p1', action: 'verdict-recorded', detail: { verdict: 'drop' }, batchId: 'b1' })
    store.appendAudit({ at: '2026-12-25T01:00:00.000Z', postKey: 'x-post:p1', action: 'cleanup-completed', batchId: 'b1' })
    expect(store.listAudit({ postKey: 'x-post:p1' })).toHaveLength(2)
    expect(store.listAudit({ action: 'verdict-recorded' })[0]).toMatchObject({ detail: { verdict: 'drop' }, batchId: 'b1' })
    expect(store.listAudit({ since: '2026-12-25T00:30:00.000Z' }).map((row) => row.action)).toEqual(['cleanup-completed'])
    expect(() => store.appendAudit({ at: NOW, postKey: 'x', action: 'not-an-action' as never })).toThrow()
  })

  it('保留期清理：过期判定/尝试/审计被清；pending drop 与未过期项保留', () => {
    const store = createMonkeyPostValueStore(':memory:')
    const old = '2026-11-01T00:00:00.000Z'
    store.recordVerdict({
      postKey: 'x-post:old-keep', postId: 'old-keep', verdict: 'keep', contentSig: 's',
      judgedAt: old, cleanupState: 'none', now: old
    })
    store.recordVerdict({
      postKey: 'x-post:old-drop-done', postId: 'old-drop-done', verdict: 'drop', contentSig: 's',
      judgedAt: old, cleanupState: 'done', now: old
    })
    store.recordVerdict({
      postKey: 'x-post:old-drop-pending', postId: 'old-drop-pending', verdict: 'drop', contentSig: 's',
      judgedAt: old, cleanupState: 'pending', now: old
    })
    store.recordVerdict({
      postKey: 'x-post:recent', postId: 'recent', verdict: 'keep', contentSig: 's',
      judgedAt: NOW, cleanupState: 'none', now: NOW
    })
    store.recordAttempt({ postKey: 'x-post:old-attempt', contentSig: 's', attempts: 1, nextAttemptAt: old, now: old })
    store.recordAttempt({ postKey: 'x-post:new-attempt', contentSig: 's', attempts: 1, nextAttemptAt: NOW, now: NOW })
    store.appendAudit({ at: old, postKey: 'x-post:old', action: 'verdict-recorded' })
    store.appendAudit({ at: NOW, postKey: 'x-post:recent', action: 'verdict-recorded' })

    const pruned = store.pruneOlderThan('2026-12-01T00:00:00.000Z')
    expect(pruned).toEqual({ verdicts: 2, attempts: 1, audits: 1 })
    expect(store.listVerdicts().map((row) => row.postKey).sort()).toEqual(['x-post:old-drop-pending', 'x-post:recent'])
    expect(store.getAttempt('x-post:new-attempt')).toBeDefined()
    expect(store.getAttempt('x-post:old-attempt')).toBeUndefined()
    expect(store.listAudit().map((row) => row.postKey)).toEqual(['x-post:recent'])
  })

  it('库版本比当前新时拒绝打开（不藏数据）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'monkey-post-value-store-'))
    const file = join(dir, 'newer.sqlite')
    try {
      const db = openSqliteDatabase(file)
      db.exec(`pragma user_version = ${monkeyPostValueStorePolicy.schemaVersion + 1}`)
      db.close()
      expect(() => createMonkeyPostValueStore(file)).toThrow('monkey-post-value-store-schema-newer-than-supported')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
