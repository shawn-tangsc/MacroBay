import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const CAPTURED_AT = '2026-12-24T14:30:00.000Z'
const capture = (slugs: readonly string[], capturedAt = CAPTURED_AT): SquareHotTopicsCapture => ({
  capturedAt,
  sourcePage: 'https://www.binance.com/zh-CN/square/trends',
  items: slugs.map((slug, index) => ({
    rank: index + 1,
    topicTag: `#${slug}`,
    topicUrl: `https://www.binance.com/zh-CN/square/hashtag/${slug}`,
    discussingCount: 100 + index
  }))
})

const OLD_SCHEMA = `
  create table square_hot_topic (
    captured_at text not null,
    rank integer not null,
    topic_tag text not null,
    topic_url text not null,
    coin_symbol text,
    coin_change text,
    discussing_count integer,
    source_page text not null,
    primary key (captured_at, rank)
  );
`

const directories: string[] = []
afterEach(() => {
  for (const dir of directories) rmSync(dir, { recursive: true, force: true })
  directories.length = 0
})
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mi-square-new-ledger-'))
  directories.push(dir)
  return join(dir, 'intelligence-square-hot-topics.sqlite')
}

describe('square_hot_topic_new 账本', () => {
  it('persists across reopening; first insert only, drop/return does not reinsert', () => {
    const file = tempFile()
    const store = createSquareHotTopicsStore(file)
    store.replaceCapture(capture(['Alpha', 'Beta']))
    const inserted = store.insertNewTopics({
      capturedAt: CAPTURED_AT,
      items: store.listTopicStates().map((s) => ({
        slug: s.slug, topicTag: s.topicTag, topicUrl: s.topicUrl, rank: s.rank,
        ...(s.discussingCount === undefined ? {} : { discussingCount: s.discussingCount })
      }))
    })
    expect(inserted.map((row) => row.slug)).toEqual(['Alpha', 'Beta'])

    const reopened = createSquareHotTopicsStore(file)
    expect(reopened.listNewTopics().map((row) => row.slug).sort()).toEqual(['Alpha', 'Beta'])
    expect(reopened.listNewTopics()[0]).toMatchObject({
      topicTag: '#Alpha', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/Alpha',
      rank: 1, discussingCount: 100, firstCapturedAt: CAPTURED_AT
    })
    // 掉榜再回榜：slug 已在账本，永远不再算新。
    reopened.replaceCapture(capture(['Alpha'], '2026-12-24T15:00:00.000Z'))
    expect(reopened.insertNewTopics({ capturedAt: '2026-12-24T15:00:00.000Z', items: reopened.listTopicStates() })).toEqual([])
  })

  it('creates the ledger table on an old database without dropping the existing board', () => {
    const file = tempFile()
    const raw = new DatabaseSync(file)
    raw.exec(OLD_SCHEMA)
    raw.prepare(`insert into square_hot_topic (
      captured_at, rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page
    ) values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      '2026-12-10T14:13:39.785Z', 1, '#OldTopic',
      'https://www.binance.com/zh-CN/square/hashtag/OldTopic', null, null, 417,
      'https://www.binance.com/zh-CN/square/trends'
    )
    raw.close()

    const store = createSquareHotTopicsStore(file)
    expect(store.readLatest('2026-12-24T14:30:00.000Z')?.capture.items[0]?.topicTag).toBe('#OldTopic')
    expect(store.listNewTopics()).toEqual([])
    const check = new DatabaseSync(file)
    const table = check.prepare(`select name from sqlite_master where type='table' and name='square_hot_topic_new'`).get()
    check.close()
    expect(table).toBeDefined()
  })

  it('applyTopicClassification writes market_info once (first decision wins); false stays filtered', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['Market', 'Tutorial', 'Unknown']))
    store.insertNewTopics({ capturedAt: CAPTURED_AT, items: store.listTopicStates() })
    store.applyTopicClassification({ slug: 'Market', classification: { marketInfo: true, importance: 4 }, interpretedState: 'pending' })
    store.applyTopicClassification({ slug: 'Tutorial', classification: { marketInfo: false, importance: 3 }, interpretedState: 'none' })
    store.applyTopicClassification({ slug: 'Unknown', classification: { importance: 3 }, interpretedState: 'none' })
    const bySlug = new Map(store.listNewTopics().map((row) => [row.slug, row]))
    expect(bySlug.get('Market')?.marketInfo).toBe(true)
    expect(bySlug.get('Tutorial')?.marketInfo).toBe(false)
    expect(bySlug.get('Unknown')?.marketInfo).toBeUndefined()
    // 补问/后续写入不改已定的结论。
    store.applyTopicClassification({ slug: 'Tutorial', classification: { marketInfo: true }, interpretedState: 'none' })
    expect(store.listNewTopics().find((row) => row.slug === 'Tutorial')?.marketInfo).toBe(false)
    expect(store.applyNewTopicsMarketInfo([{ slug: 'Unknown', marketInfo: true }, { slug: 'Tutorial', marketInfo: true }])).toBe(1)
    expect(store.listNewTopics().find((row) => row.slug === 'Unknown')?.marketInfo).toBe(true)
  })

  it('push attempt and notified markers are separate and idempotent', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['A']))
    store.insertNewTopics({ capturedAt: CAPTURED_AT, items: store.listTopicStates() })
    store.applyTopicClassification({ slug: 'A', classification: { marketInfo: true }, interpretedState: 'none' })
    expect(store.markNewTopicsPushAttempted({ slugs: ['A'], attemptedAt: '2026-12-24T15:00:00.000Z' })).toBe(1)
    expect(store.markNewTopicsPushAttempted({ slugs: ['A'], attemptedAt: '2026-12-24T15:05:00.000Z' })).toBe(0)
    expect(store.markNewTopicsNotified({ slugs: ['A'], notifiedAt: '2026-12-24T15:06:00.000Z', notificationRecordId: 'rec-1' })).toBe(1)
    expect(store.markNewTopicsNotified({ slugs: ['A'], notifiedAt: '2026-12-24T15:07:00.000Z', notificationRecordId: 'rec-2' })).toBe(0)
    expect(store.listNewTopics()[0]).toMatchObject({
      pushAttemptedAt: '2026-12-24T15:00:00.000Z',
      notifiedAt: '2026-12-24T15:06:00.000Z',
      notificationRecordId: 'rec-1'
    })
  })
})
