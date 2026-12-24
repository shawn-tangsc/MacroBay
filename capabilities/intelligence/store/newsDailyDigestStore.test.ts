import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createNewsDailyDigestStore, newsDailyDigestStorePolicy } from './newsDailyDigestStore'

const BASE = {
  localDate: '2026-12-25',
  timeZone: 'Asia/Shanghai',
  state: 'sent' as const,
  counts: { news: 2, hotTopics: 2, bloggerViews: 1 },
  generatedAt: '2026-12-25T12:00:00.000Z',
  updatedAt: '2026-12-25T12:00:00.000Z'
}

describe('每日申猴情报摘要幂等记录库', () => {
  it('按 (localDate, timeZone) 读写，字段与计数完整往返', () => {
    const store = createNewsDailyDigestStore(':memory:')
    expect(store.get('2026-12-25', 'Asia/Shanghai')).toBeUndefined()
    const written = store.record({ ...BASE, notificationRecordId: 'rec-1' })
    expect(written).toMatchObject({ notificationRecordId: 'rec-1', counts: BASE.counts, state: 'sent' })
    expect(store.get('2026-12-25', 'Asia/Shanghai')).toEqual({ ...BASE, notificationRecordId: 'rec-1' })
    expect(store.get('2026-12-25', 'America/New_York')).toBeUndefined()
  })

  it('同一 (localDate, timeZone) 先写的那条为准，后写不覆盖（重跑不重发）', () => {
    const store = createNewsDailyDigestStore(':memory:')
    store.record({ ...BASE, state: 'skipped', reasonCode: 'no-content', counts: { news: 0, hotTopics: 0, bloggerViews: 0 } })
    const second = store.record({ ...BASE, state: 'sent', notificationRecordId: 'rec-2' })
    expect(second.state).toBe('skipped')
    expect(second.reasonCode).toBe('no-content')
    expect(store.list()).toHaveLength(1)
  })

  it('失败记录可落库并读回（状态闭集 + 原因码）', () => {
    const store = createNewsDailyDigestStore(':memory:')
    store.record({ ...BASE, state: 'failed', reasonCode: 'submit-rejected', counts: { news: 1, hotTopics: 0, bloggerViews: 0 } })
    expect(store.get('2026-12-25', 'Asia/Shanghai')).toMatchObject({ state: 'failed', reasonCode: 'submit-rejected' })
  })

  it('库版本比当前新时拒绝打开（不藏数据）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'monkey-daily-digest-store-'))
    const file = join(dir, 'newer.sqlite')
    try {
      const db = openSqliteDatabase(file)
      db.exec(`pragma user_version = ${newsDailyDigestStorePolicy.schemaVersion + 1}`)
      db.close()
      expect(() => createNewsDailyDigestStore(file)).toThrow('monkey-daily-digest-store-schema-newer-than-supported')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
