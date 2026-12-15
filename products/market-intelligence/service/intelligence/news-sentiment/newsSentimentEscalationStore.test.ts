import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { CREATE_ESCALATION_TABLE_SQL, createEscalationStore } from './newsSentimentEscalationStore'

/**
 * 待升级表（用户 2026-12-10 拍板：正文缺失 → 升级给申猴）。
 *
 * 这张表是「没有判定」的那一类记录，与 `news_sentiment`（要求极性/强度）分开；
 * 读写口径只有一条要钉：**一条新闻一行**，入队一次就标 `handled_at`，不被每轮评分重新排队。
 */
function freshStore() {
  const db = new DatabaseSync(':memory:')
  db.exec(CREATE_ESCALATION_TABLE_SQL)
  return { db, store: createEscalationStore(db) }
}

const base = { itemId: 'item-a', reason: 'body-missing' as const, bodyChars: 0, bodyState: 'failed', now: '2026-12-10T01:00:00.000Z' }

describe('待升级表', () => {
  it('第一次写 → inserted，字段齐全，且读得到（等待入队）', () => {
    const { store } = freshStore()
    expect(store.record({ ...base, failureCode: 'fetch-failed:502' })).toBe('inserted')

    const pending = store.listPending(10)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      itemId: 'item-a',
      reason: 'body-missing',
      bodyChars: 0,
      bodyState: 'failed',
      failureCode: 'fetch-failed:502',
      attempts: 1
    })
  })

  it('同一 item 再次升级 → 仍是一行，attempts 加一', () => {
    const { store } = freshStore()
    store.record(base)
    expect(store.record({ ...base, bodyState: 'too-short', bodyChars: 90 })).toBe('updated')
    expect(store.count()).toBe(1)
    expect(store.listPending(10)[0]).toMatchObject({ attempts: 2, bodyState: 'too-short', bodyChars: 90 })
  })

  it('入队标记之后不再重复入队：再升级一次也不会回到待处理列表', () => {
    const { store } = freshStore()
    store.record(base)
    store.markHandled('item-a', '2026-12-10T01:05:00.000Z')
    expect(store.listPending(10)).toEqual([])

    // 分数侧下一轮还会再写一次（同一 item）：只加 attempts，不抢回队列。
    store.record(base)
    expect(store.listPending(10)).toEqual([])
    expect(store.count()).toBe(1)
  })

  it('升级行带发布时间：写进去读得出来（时新窗要用它，不是 created_at）', () => {
    const { store } = freshStore()
    store.record({ ...base, publishedAt: '2026-12-09T22:00:00.000Z' })
    expect(store.listPending(10)[0]).toMatchObject({ publishedAt: '2026-12-09T22:00:00.000Z' })
  })

  it('拿不到发布时间就写 NULL，不拿 created_at 顶', () => {
    const { store } = freshStore()
    store.record(base)
    const row = store.listPending(10)[0]
    expect(row?.publishedAt).toBeUndefined()
    expect(row?.createdAt).toBe('2026-12-10T01:00:00.000Z')
  })

  it('v12 旧行（没有 published_at 列）读出来是 NULL，不报错', () => {
    const db = new DatabaseSync(':memory:')
    // v12 那张表的形状：没有 published_at；先建它、写一行，再用今天的建表语句补列。
    db.exec(`
      create table news_sentiment_escalation (
        item_id text primary key, story_key text, reason text not null,
        body_chars integer not null, body_state text not null, failure_code text,
        created_at text not null, attempts integer not null default 1, handled_at text
      );
    `)
    db.prepare(`insert into news_sentiment_escalation
      (item_id, story_key, reason, body_chars, body_state, failure_code, created_at, attempts, handled_at)
      values (?, ?, ?, ?, ?, ?, ?, 1, null)`)
      .run('item-old', null, 'body-missing', 0, 'failed', 'fetch-failed:502', '2026-12-09T01:00:00.000Z')
    db.exec('alter table news_sentiment_escalation add column published_at text')

    const store = createEscalationStore(db)
    const row = store.listPending(10)[0]
    expect(row?.itemId).toBe('item-old')
    expect(row?.publishedAt).toBeUndefined()
    expect(row?.failureCode).toBe('fetch-failed:502')
  })

  it('表为空 → 待处理列表为空（不产生任何入队）', () => {
    const { store } = freshStore()
    expect(store.count()).toBe(0)
    expect(store.listPending(10)).toEqual([])
  })
})
