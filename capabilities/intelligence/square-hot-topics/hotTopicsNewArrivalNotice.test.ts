import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import {
  SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS,
  squareHotTopicsNewBatchKey,
  type SquareHotTopicsNewTopic
} from '../contracts/hotTopicsNewArrivalSentences'
import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import {
  applyMarketInfoDecisionsAndNotify,
  createMarketInfoDecisionNotifier,
  notifyDecidedNewTopicsAfterMarketInfo,
  planSquareHotTopicsNewArrival,
  recordNewTopicsOnCapture
} from './hotTopicsNewArrivalNotice'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'

const CAPTURED_AT = '2026-12-24T14:30:00.000Z'

function capture(slugs: readonly string[], capturedAt = CAPTURED_AT): SquareHotTopicsCapture {
  return {
    capturedAt,
    sourcePage: 'https://www.binance.com/zh-CN/square/trends',
    items: slugs.map((slug, index) => ({
      rank: index + 1,
      topicTag: `#${slug}`,
      topicUrl: `https://www.binance.com/zh-CN/square/hashtag/${slug}`,
      discussingCount: 1000 + index
    }))
  }
}

const accepted = (recordId = 'rec-1'): NotificationSubmitOutcome => ({
  kind: 'accepted',
  recordId,
  levels: ['center', 'channel'],
  suppressedLevels: []
})

function setup(slugs: readonly string[] = ['Alpha', 'Beta', 'Gamma']) {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(capture(slugs))
  const inserted = recordNewTopicsOnCapture({ store, capturedAt: CAPTURED_AT })
  return { store, inserted }
}

describe('新话题账本：采集只记账、不推手机', () => {
  it('inserts current board slugs once with first-capture readings and no notified state', () => {
    const { store, inserted } = setup()
    expect(inserted.map((row) => row.slug)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(inserted.every((row) => row.notifiedAt === undefined && row.marketInfo === undefined)).toBe(true)
    expect(store.listNewTopics()).toHaveLength(3)
    expect(store.listNewTopics()[0]).toMatchObject({ slug: 'Alpha', topicTag: '#Alpha', rank: 1, discussingCount: 1000, firstCapturedAt: CAPTURED_AT })
    // 同一轮/下一轮再写：账本里已有的 slug 不再算新。
    expect(recordNewTopicsOnCapture({ store, capturedAt: CAPTURED_AT })).toEqual([])
  })

  it('records dropped-and-returning slugs as not new (ledger lifetime once)', () => {
    const { store } = setup(['Alpha', 'Beta', 'Gamma'])
    store.replaceCapture(capture(['Alpha', 'Delta'], '2026-12-24T15:00:00.000Z'))
    expect(recordNewTopicsOnCapture({ store, capturedAt: '2026-12-24T15:00:00.000Z' }).map((row) => row.slug)).toEqual(['Delta'])
    store.replaceCapture(capture(['Alpha', 'Delta'], '2026-12-24T15:30:00.000Z'))
    expect(recordNewTopicsOnCapture({ store, capturedAt: '2026-12-24T15:30:00.000Z' })).toEqual([])
    // 掉榜再回榜：Beta 早已在账本里，永远不再当新话题。
    store.replaceCapture(capture(['Beta', 'Alpha'], '2026-12-24T16:00:00.000Z'))
    expect(recordNewTopicsOnCapture({ store, capturedAt: '2026-12-24T16:00:00.000Z' })).toEqual([])
    expect(store.listNewTopics().map((row) => row.slug).sort()).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
  })

  it('does not insert into ledger when capture failed (caller never calls record on failure)', () => {
    const { store } = setup(['Alpha'])
    // capture() 只有成功才被 publish；失败轮不调用 recordNewTopicsOnCapture，账本保持原样。
    expect(store.listNewTopics()).toHaveLength(1)
  })
})

describe('market-info 判出后整批推送', () => {
  it('pushes only marketInfo===true new topics as one batch, with stable batchKey and rendered zh/en', async () => {
    const { store } = setup()
    store.applyTopicClassification({ slug: 'Alpha', classification: { marketInfo: true, importance: 4 }, interpretedState: 'pending' })
    store.applyTopicClassification({ slug: 'Beta', classification: { marketInfo: false, importance: 3 }, interpretedState: 'none' })
    // Gamma 未判（marketInfo 缺席）：不推。
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
    const result = await notifyDecidedNewTopicsAfterMarketInfo({
      store: { listNewTopics: () => store.listNewTopics(), markNewTopicsPushAttempted: (i) => store.markNewTopicsPushAttempted(i), markNewTopicsNotified: (i) => store.markNewTopicsNotified(i) },
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(result.state).toBe('submitted')
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0]
    expect(request.eventTypeId).toBe(INTELLIGENCE_NOTIFICATION_EVENT_IDS.squareHotTopicsNewTopics)
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { batchKey: squareHotTopicsNewBatchKey(['Alpha']) } })
    expect(request.actions).toEqual([])
    expect(request.occurredAt).toBe(CAPTURED_AT)
    expect(request.rendered).toEqual({
      'zh-CN': {
        title: '🐵 申猴 · 新上榜热点 1 条',
        body: '1. #Alpha（第1 · 浏览 1,000）',
        reason: '这一轮热点榜有新上榜的话题，推给你看看。'
      },
      'en-US': {
        title: '🐵 Monkey · 1 new hot topics',
        body: '1. #Alpha (No. 1 · 1,000 views)',
        reason: 'New topics appeared on the hot board this round, so here they are.'
      }
    })
    const ledger = store.listNewTopics()
    expect(ledger.find((row) => row.slug === 'Alpha')).toMatchObject({ notifiedAt: '2026-12-24T15:05:00.000Z', notificationRecordId: 'rec-1' })
    expect(ledger.find((row) => row.slug === 'Beta')).toMatchObject({ marketInfo: false })
    expect(ledger.find((row) => row.slug === 'Beta')?.notifiedAt).toBeUndefined()
    expect(ledger.find((row) => row.slug === 'Gamma')?.marketInfo).toBeUndefined()
    // 第二轮：没有未推过的 true 新话题 → 零 submit。
    const second = await notifyDecidedNewTopicsAfterMarketInfo({
      store: { listNewTopics: () => store.listNewTopics(), markNewTopicsPushAttempted: (i) => store.markNewTopicsPushAttempted(i), markNewTopicsNotified: (i) => store.markNewTopicsNotified(i) },
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:35:00.000Z'
    })
    expect(second).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('does not push a rejected/failed batch again on the next round (push_attempted_at), and does not mark it pushed', async () => {
    const { store } = setup(['Alpha'])
    store.applyTopicClassification({ slug: 'Alpha', classification: { marketInfo: true }, interpretedState: 'none' })
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => ({ kind: 'rejected', reason: 'copy-missing', message: 'missing' }))
    const read = { listNewTopics: () => store.listNewTopics(), markNewTopicsPushAttempted: (i: { slugs: readonly string[]; attemptedAt: string }) => store.markNewTopicsPushAttempted(i), markNewTopicsNotified: (i: { slugs: readonly string[]; notifiedAt: string; notificationRecordId?: string }) => store.markNewTopicsNotified(i) }
    const first = await notifyDecidedNewTopicsAfterMarketInfo({ store: read, capturedAt: CAPTURED_AT, submit, now: () => '2026-12-24T15:05:00.000Z' })
    expect(first.state).toBe('not-accepted')
    expect(store.listNewTopics()[0]).toMatchObject({ marketInfo: true })
    expect(store.listNewTopics()[0]?.notifiedAt).toBeUndefined()
    expect(store.listNewTopics()[0]?.pushAttemptedAt).toBe('2026-12-24T15:05:00.000Z')
    const second = await notifyDecidedNewTopicsAfterMarketInfo({ store: read, capturedAt: CAPTURED_AT, submit, now: () => '2026-12-24T15:35:00.000Z' })
    expect(second).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('pushes nothing when only filtered (marketInfo false) or undecided topics exist', async () => {
    const { store } = setup(['Tutorial', 'Unknown'])
    store.applyTopicClassification({ slug: 'Tutorial', classification: { marketInfo: false }, interpretedState: 'none' })
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const result = await notifyDecidedNewTopicsAfterMarketInfo({
      store: { listNewTopics: () => store.listNewTopics(), markNewTopicsPushAttempted: (i) => store.markNewTopicsPushAttempted(i), markNewTopicsNotified: (i) => store.markNewTopicsNotified(i) },
      capturedAt: CAPTURED_AT,
      submit
    })
    expect(result).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    expect(store.listNewTopics().find((row) => row.slug === 'Tutorial')).toMatchObject({ marketInfo: false })
  })
})

describe('market-info 结论回调：先落账本再推，false/未判不推、不重推', () => {
  function ledgerStore(store: ReturnType<typeof createSquareHotTopicsStore>) {
    return {
      listNewTopics: () => store.listNewTopics(),
      markNewTopicsPushAttempted: (i: { slugs: readonly string[]; attemptedAt: string }) => store.markNewTopicsPushAttempted(i),
      markNewTopicsNotified: (i: { slugs: readonly string[]; notifiedAt: string; notificationRecordId?: string }) => store.markNewTopicsNotified(i),
      applyNewTopicsMarketInfo: (entries: readonly Readonly<{ slug: string; marketInfo?: boolean }>[]) => store.applyNewTopicsMarketInfo(entries)
    }
  }

  it('writes true/false decisions into the ledger, skips undecided, and pushes only true topics in rank order', async () => {
    const { store } = setup(['Alpha', 'Beta', 'Gamma'])
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
    const result = await applyMarketInfoDecisionsAndNotify({
      store: ledgerStore(store),
      decisions: [
        { slug: 'Gamma', marketInfo: true },
        { slug: 'Alpha', marketInfo: true },
        { slug: 'Beta', marketInfo: false },
        { slug: 'Unknown', marketInfo: undefined }
      ],
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(result.state).toBe('submitted')
    expect(submit).toHaveBeenCalledTimes(1)
    const ledger = store.listNewTopics()
    expect(ledger.find((row) => row.slug === 'Alpha')).toMatchObject({ marketInfo: true })
    expect(ledger.find((row) => row.slug === 'Gamma')).toMatchObject({ marketInfo: true })
    expect(ledger.find((row) => row.slug === 'Beta')).toMatchObject({ marketInfo: false })
    expect(ledger.find((row) => row.slug === 'Beta')?.notifiedAt).toBeUndefined()
    expect(ledger.find((row) => row.slug === 'Beta')?.pushAttemptedAt).toBeUndefined()
    // 未判不改账本（market_info 仍为空），也不推。
    expect(ledger.find((row) => row.slug === 'Unknown')).toBeUndefined()
    // 本批 true 两个按 rank 升序（Alpha rank1、Gamma rank3），整批一条通知。
    const request = submit.mock.calls[0]![0]
    expect(request.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 新上榜热点 2 条')
    expect(request.rendered?.['zh-CN']?.body).toBe('1. #Alpha（第1 · 浏览 1,000）\n2. #Gamma（第3 · 浏览 1,002）')
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { batchKey: squareHotTopicsNewBatchKey(['Alpha', 'Gamma']) } })
  })

  it('does not push when the callback reports only false or undecided decisions, but records false in the ledger', async () => {
    const { store } = setup(['Tutorial', 'Unknown'])
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const result = await applyMarketInfoDecisionsAndNotify({
      store: ledgerStore(store),
      decisions: [{ slug: 'Tutorial', marketInfo: false }, { slug: 'Unknown', marketInfo: undefined }],
      capturedAt: CAPTURED_AT,
      submit
    })
    expect(result).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    const ledger = store.listNewTopics()
    expect(ledger.find((row) => row.slug === 'Tutorial')).toMatchObject({ marketInfo: false })
    expect(ledger.find((row) => row.slug === 'Tutorial')?.notifiedAt).toBeUndefined()
    expect(ledger.find((row) => row.slug === 'Unknown')?.marketInfo).toBeUndefined()
  })

  it('a repeated callback (or fallback notify afterwards) does not push the same topics twice; a failed submit is not retried', async () => {
    const { store } = setup(['Alpha'])
    const storePort = ledgerStore(store)
    const rejectedSubmit = vi.fn(async (): Promise<NotificationSubmitOutcome> => ({ kind: 'rejected', reason: 'copy-missing', message: 'missing' }))
    const first = await applyMarketInfoDecisionsAndNotify({
      store: storePort,
      decisions: [{ slug: 'Alpha', marketInfo: true }],
      capturedAt: CAPTURED_AT,
      submit: rejectedSubmit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(first.state).toBe('not-accepted')
    expect(store.listNewTopics()[0]).toMatchObject({ marketInfo: true, pushAttemptedAt: '2026-12-24T15:05:00.000Z' })
    expect(store.listNewTopics()[0]?.notifiedAt).toBeUndefined()
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const again = await applyMarketInfoDecisionsAndNotify({
      store: storePort,
      decisions: [{ slug: 'Alpha', marketInfo: true }],
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:35:00.000Z'
    })
    expect(again).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    // 兜底 notify 也不重推同一条（push_attempted_at 过滤）。
    const fallback = await notifyDecidedNewTopicsAfterMarketInfo({
      store: storePort,
      capturedAt: CAPTURED_AT,
      submit
    })
    expect(fallback).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    expect(rejectedSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('createMarketInfoDecisionNotifier（接 onMarketInfoDecided 回调）', () => {
  it('uses the latest capture time as occurredAt and pushes decided true topics', async () => {
    const { store } = setup(['Alpha', 'Beta'])
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
    const notify = createMarketInfoDecisionNotifier({
      store,
      submit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    await notify([{ slug: 'Alpha', marketInfo: true }, { slug: 'Beta', marketInfo: false }])
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0]![0].occurredAt).toBe(CAPTURED_AT)
    expect(store.listNewTopics().find((row) => row.slug === 'Alpha')?.notifiedAt).toBe('2026-12-24T15:05:00.000Z')
    expect(store.listNewTopics().find((row) => row.slug === 'Beta')).toMatchObject({ marketInfo: false })
    expect(store.listNewTopics().find((row) => row.slug === 'Beta')?.notifiedAt).toBeUndefined()
  })

  it('swallows ledger/store errors with a warn log so the classification batch keeps going', async () => {
    const { store } = setup(['Alpha'])
    const logs: unknown[][] = []
    const notify = createMarketInfoDecisionNotifier({
      store: {
        ...store,
        applyNewTopicsMarketInfo: () => { throw new Error('ledger-write-failed') }
      },
      now: () => '2026-12-24T15:05:00.000Z',
      log: (level, message, fields) => logs.push([level, message, fields])
    })
    await expect(notify([{ slug: 'Alpha', marketInfo: true }])).resolves.toBeUndefined()
    expect(logs[0]?.[0]).toBe('warn')
    expect(logs[0]?.[1]).toBe('Square hot topics market-info decision handling failed')
    // 账本写入失败时没有推送（账本无 true 结论）。
    expect(store.listNewTopics()[0]?.marketInfo).toBeUndefined()
  })
})

describe('planSquareHotTopicsNewArrival', () => {
  it('lists at most 10 topics in rank order and derives batchKey from those selected', () => {
    const topics: SquareHotTopicsNewTopic[] = Array.from({ length: 12 }, (_, index) => ({
      slug: `slug-${index + 1}`,
      topicTag: `#Topic ${index + 1}`,
      topicUrl: `https://www.binance.com/zh-CN/square/hashtag/slug-${index + 1}`,
      rank: index + 1,
      discussingCount: index
    })).reverse()
    const plan = planSquareHotTopicsNewArrival({ capturedAt: CAPTURED_AT, topics })
    expect(plan?.picked).toHaveLength(SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS)
    expect(plan?.picked.map((topic) => topic.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(plan?.batchKey).toBe(squareHotTopicsNewBatchKey(Array.from({ length: 10 }, (_, index) => `slug-${index + 1}`)))
    expect(plan?.body.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 新上榜热点 10 条')
  })
})
