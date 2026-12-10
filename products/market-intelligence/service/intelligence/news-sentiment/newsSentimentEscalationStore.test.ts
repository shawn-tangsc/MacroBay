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

  it('表为空 → 待处理列表为空（不产生任何入队）', () => {
    const { store } = freshStore()
    expect(store.count()).toBe(0)
    expect(store.listPending(10)).toEqual([])
  })
})
