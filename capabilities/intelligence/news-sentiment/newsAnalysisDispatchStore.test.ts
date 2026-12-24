import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildNewsSentimentRecord } from './newsSentimentRecordBuilder'
import { createNewsSentimentSqliteStore } from './newsSentimentStore'
import { LEGACY_DISPATCH_MIGRATION_ID } from './newsAnalysisDispatchStore'

function admissionRecord(itemId: string, publishedAt: string, scoredAt: string) {
  return buildNewsSentimentRecord({
    item: { itemId, sourceId: 'binance-square-news', publishedAt, title: `t-${itemId}` },
    judgment: { polarity: 'neutral', symbols: [], reasonCode: 'other', entities: [], eventKind: 'other', caveats: [] },
    scoredLanguage: 'zh-CN',
    entities: [],
    eventKind: 'other',
    promptVersion: 'news-admission-v1',
    bodyCaveats: [],
    caveats: [],
    now: scoredAt
  })
}

describe('news_analysis_dispatch 账本（schema 18）', () => {
  it('records admission once as pending and never resets a terminal/succeeded row back to pending', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const first = store.recordAdmissionDispatch({
      itemId: 'item-a', dedupeKey: 'item:item-a', publishedAt: '2026-12-25T01:00:00.000Z', admittedAt: '2026-12-25T01:01:00.000Z'
    })
    expect(first).toMatchObject({ itemId: 'item-a', dedupeKey: 'item:item-a', state: 'pending', attempts: 0 })
    store.markDispatchTerminal({ itemId: 'item-a', reasonCode: 'sentiment-stale', terminalAt: '2026-12-25T05:00:00.000Z' })
    const again = store.recordAdmissionDispatch({
      itemId: 'item-a', dedupeKey: 'item:item-a', publishedAt: '2026-12-25T01:00:00.000Z', admittedAt: '2026-12-25T05:01:00.000Z'
    })
    expect(again).toMatchObject({ state: 'terminal', reasonCode: 'sentiment-stale' })
    expect(store.listDispatches()).toHaveLength(1)
  })

  it('moves through queued / retry-wait / terminal / succeeded and lists only open rows', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.recordAdmissionDispatch({ itemId: 'item-a', dedupeKey: 'item:item-a', publishedAt: '2026-12-25T01:00:00.000Z', admittedAt: '2026-12-25T01:01:00.000Z' })
    store.recordAdmissionDispatch({ itemId: 'item-b', dedupeKey: 'item:item-b', publishedAt: '2026-12-25T01:00:00.000Z', admittedAt: '2026-12-25T01:01:00.000Z' })
    store.markDispatchQueued({ itemId: 'item-a', updatedAt: '2026-12-25T01:02:00.000Z' })
    expect(store.getDispatch('item-a')).toMatchObject({ state: 'queued' })
    store.markDispatchRetryWait({ itemId: 'item-a', reasonCode: 'market-state-cooldown', attempts: 1, nextRetryAt: '2026-12-25T01:12:00.000Z', updatedAt: '2026-12-25T01:02:00.000Z' })
    expect(store.getDispatch('item-a')).toMatchObject({ state: 'retry-wait', reasonCode: 'market-state-cooldown', attempts: 1, nextRetryAt: '2026-12-25T01:12:00.000Z' })
    store.markDispatchSucceeded({ itemId: 'item-a', updatedAt: '2026-12-25T01:03:00.000Z' })
    expect(store.getDispatch('item-a')).toMatchObject({ state: 'succeeded' })
    expect(store.listOpenDispatches().map((row) => row.itemId)).toEqual(['item-b'])
  })

  it('migrates legacy admission-only rows to terminal/sentiment-stale idempotently and rolls back by migration id only', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(admissionRecord('legacy-1', '2026-12-20T01:00:00.000Z', '2026-12-24T01:00:00.000Z'))
    store.upsertSentiment(admissionRecord('legacy-2', '2026-12-20T02:00:00.000Z', '2026-12-24T02:00:00.000Z'))
    const first = store.migrateLegacyAdmissionDispatches({ migrationId: LEGACY_DISPATCH_MIGRATION_ID, now: '2026-12-25T02:00:00.000Z' })
    expect(first).toEqual({ scanned: 2, inserted: 2 })
    expect(store.listDispatches().map((row) => row.state)).toEqual(['terminal', 'terminal'])
    expect(store.getDispatch('legacy-1')).toMatchObject({ reasonCode: 'sentiment-stale', migrationId: LEGACY_DISPATCH_MIGRATION_ID })
    const second = store.migrateLegacyAdmissionDispatches({ migrationId: LEGACY_DISPATCH_MIGRATION_ID, now: '2026-12-25T02:10:00.000Z' })
    expect(second).toEqual({ scanned: 2, inserted: 0 })
    // 回滚只删迁移行；news_sentiment 原行仍在。
    expect(store.rollbackLegacyAdmissionDispatches(LEGACY_DISPATCH_MIGRATION_ID)).toBe(2)
    expect(store.listDispatches()).toHaveLength(0)
    expect(store.getLatestSentiment('legacy-1', '2026-12-25T02:10:00.000Z')).toMatchObject({ promptVersion: 'news-admission-v1' })
  })

  it('runs the legacy migration on store open (a file reopened with old admission rows gets terminal dispatch)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'news-dispatch-'))
    const file = join(dir, 'news.sqlite')
    try {
      const first = createNewsSentimentSqliteStore(file)
      first.upsertSentiment(admissionRecord('legacy-open', '2026-12-20T01:00:00.000Z', '2026-12-24T01:00:00.000Z'))
      const reopened = createNewsSentimentSqliteStore(file)
      expect(reopened.getDispatch('legacy-open')).toMatchObject({
        state: 'terminal', reasonCode: 'sentiment-stale', migrationId: LEGACY_DISPATCH_MIGRATION_ID
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('lists admission item ids only inside the published window', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(admissionRecord('fresh', '2026-12-25T01:00:00.000Z', '2026-12-25T01:01:00.000Z'))
    store.upsertSentiment(admissionRecord('old', '2026-12-24T01:00:00.000Z', '2026-12-24T01:01:00.000Z'))
    expect(store.listAdmissionItemIds({ from: '2026-12-25T00:00:00.000Z', to: '2026-12-25T02:00:00.000Z' })).toEqual(['fresh'])
  })
})
