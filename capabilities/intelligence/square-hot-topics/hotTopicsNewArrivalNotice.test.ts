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
  planSquareHotTopicsNewArrival
} from './hotTopicsNewArrivalNotice'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'
import { seedNewTopicProofsOnCapture } from './squareHotTopicsProofRuntime'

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

function proofOf(slug: string) {
  return {
    sourceName: 'CoinDesk',
    sourceUrl: `https://www.coindesk.com/markets/${slug.toLowerCase()}/`,
    evidence: `Evidence for ${slug}.`,
    evidenceKind: 'fetched-article' as const,
    fetchedAt: '2026-12-24T14:40:00.000Z'
  }
}

function setup(slugs: readonly string[] = ['Alpha', 'Beta', 'Gamma']) {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(capture(slugs))
  const seeded = seedNewTopicProofsOnCapture({ store, capturedAt: CAPTURED_AT })
  return { store, seeded }
}

/** 测试夹具：把某个已 seed 的话题直接置为 proven+eligible 并写账本（正式路径在证明轮里）。 */
function makeProven(store: ReturnType<typeof createSquareHotTopicsStore>, slug: string): void {
  const state = store.listTopicStates().find(item => item.slug === slug)
  if (state === undefined) throw new Error(`missing topic ${slug}`)
  const proof = proofOf(slug)
  store.proofs.saveProof({
    slug: state.slug, topicTag: state.topicTag, topicUrl: state.topicUrl, rank: state.rank,
    ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
    firstSeenAt: state.firstSeenAt, marketInfo: true, state: 'proven', attempts: 1,
    lastAttemptAt: '2026-12-24T14:40:00.000Z', lastErrorCode: 'none',
    sourceUrl: proof.sourceUrl, sourceName: proof.sourceName, evidence: proof.evidence,
    evidenceKind: proof.evidenceKind, proofFetchedAt: proof.fetchedAt, eligible: true,
    updatedAt: '2026-12-24T14:40:00.000Z'
  })
  store.insertNewTopics({
    capturedAt: state.firstSeenAt,
    items: [{
      slug: state.slug, topicTag: state.topicTag, topicUrl: state.topicUrl, rank: state.rank,
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      marketInfo: true
    }]
  })
}

function ledgerStore(store: ReturnType<typeof createSquareHotTopicsStore>) {
  return {
    listNewTopics: () => store.listNewTopics(),
    markNewTopicsPushAttempted: (i: { slugs: readonly string[]; attemptedAt: string }) => store.markNewTopicsPushAttempted(i),
    markNewTopicsNotified: (i: { slugs: readonly string[]; notifiedAt: string; notificationRecordId?: string }) => store.markNewTopicsNotified(i),
    applyNewTopicsMarketInfo: (entries: readonly Readonly<{ slug: string; marketInfo?: boolean }>[]) => store.applyNewTopicsMarketInfo(entries),
    applyProofMarketInfo: (entries: readonly Readonly<{ slug: string; marketInfo?: boolean }>[], updatedAt?: string) => store.applyProofMarketInfo(entries, updatedAt)
  }
}

describe('采集只 seed proof pending，不写账本、不推', () => {
  it('capture 后只建 pending 证明；重复 seed 不新增；不落 square_hot_topic_new', () => {
    const { store, seeded } = setup()
    expect(seeded).toBe(3)
    expect(store.listNewTopics()).toEqual([])
    expect(store.proofs.getProof('Alpha')).toMatchObject({ state: 'pending', attempts: 0 })
    expect(seedNewTopicProofsOnCapture({ store, capturedAt: CAPTURED_AT })).toBe(0)
    expect(store.listNewTopics()).toEqual([])
  })
})

describe('market-info 判出后只推 proven+eligible 的新话题', () => {
  it('pushes proven rows as one batch with proof line, stable batchKey and reasonKind internal; excludes non-proof rows', async () => {
    const { store } = setup(['Alpha', 'Beta', 'Gamma'])
    makeProven(store, 'Alpha')
    makeProven(store, 'Gamma')
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
    const result = await notifyDecidedNewTopicsAfterMarketInfo({
      store: ledgerStore(store),
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(result.state).toBe('submitted')
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0]
    expect(request.eventTypeId).toBe(INTELLIGENCE_NOTIFICATION_EVENT_IDS.squareHotTopicsNewTopics)
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { batchKey: squareHotTopicsNewBatchKey(['Alpha', 'Gamma']) } })
    expect(request.actions).toEqual([])
    expect(request.occurredAt).toBe(CAPTURED_AT)
    const zh = request.rendered?.['zh-CN']!
    expect(zh.title).toBe('🐵 申猴 · 新上榜热点 2 条')
    expect(zh.body).toBe([
      '1. #Alpha（第1 · 浏览 1,000）',
      '来源：CoinDesk · Evidence for Alpha.',
      '2. #Gamma（第3 · 浏览 1,002）',
      '来源：CoinDesk · Evidence for Gamma.'
    ].join('\n'))
    expect(zh.reasonKind).toBe('internal')
    expect(request.rendered?.['en-US']?.body).toBe([
      '1. #Alpha (No. 1 · 1,000 views)',
      'Source: CoinDesk · Evidence for Alpha.',
      '2. #Gamma (No. 3 · 1,002 views)',
      'Source: CoinDesk · Evidence for Gamma.'
    ].join('\n'))
    expect(store.listNewTopics().find(row => row.slug === 'Alpha')).toMatchObject({ marketInfo: true, notifiedAt: '2026-12-24T15:05:00.000Z', notificationRecordId: 'rec-1' })
    expect(store.listNewTopics().find(row => row.slug === 'Gamma')).toMatchObject({ notifiedAt: '2026-12-24T15:05:00.000Z' })
    const second = await notifyDecidedNewTopicsAfterMarketInfo({ store: ledgerStore(store), capturedAt: CAPTURED_AT, submit, now: () => '2026-12-24T15:35:00.000Z' })
    expect(second).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('does not push a rejected batch again (push_attempted_at) and does not mark it pushed', async () => {
    const { store } = setup(['Alpha'])
    makeProven(store, 'Alpha')
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => ({ kind: 'rejected', reason: 'copy-missing', message: 'missing' }))
    const first = await notifyDecidedNewTopicsAfterMarketInfo({ store: ledgerStore(store), capturedAt: CAPTURED_AT, submit, now: () => '2026-12-24T15:05:00.000Z' })
    expect(first.state).toBe('not-accepted')
    expect(store.listNewTopics()[0]).toMatchObject({ marketInfo: true })
    expect(store.listNewTopics()[0]?.notifiedAt).toBeUndefined()
    expect(store.listNewTopics()[0]?.pushAttemptedAt).toBe('2026-12-24T15:05:00.000Z')
    const second = await notifyDecidedNewTopicsAfterMarketInfo({ store: ledgerStore(store), capturedAt: CAPTURED_AT, submit, now: () => '2026-12-24T15:35:00.000Z' })
    expect(second).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('pushes nothing when only non-proven / filtered / undecided rows exist', async () => {
    const { store } = setup(['Tutorial', 'Unknown'])
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const result = await notifyDecidedNewTopicsAfterMarketInfo({ store: ledgerStore(store), capturedAt: CAPTURED_AT, submit })
    expect(result).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    expect(store.listNewTopics()).toEqual([])
  })
})

describe('market-info 结论回调：写证明/旧账本结论；默认不推时等证明轮', () => {
  it('notify:false writes proof market_info true/false and skips undecided, without pushing', async () => {
    const { store } = setup(['Alpha', 'Beta', 'Gamma'])
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const result = await applyMarketInfoDecisionsAndNotify({
      store: ledgerStore(store),
      decisions: [
        { slug: 'Gamma', marketInfo: true },
        { slug: 'Alpha', marketInfo: false },
        { slug: 'Beta', marketInfo: undefined }
      ],
      capturedAt: CAPTURED_AT,
      submit,
      notify: false,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(result).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    expect(store.proofs.getProof('Gamma')).toMatchObject({ marketInfo: true, state: 'pending' })
    expect(store.proofs.getProof('Alpha')).toMatchObject({ marketInfo: false, state: 'filtered' })
    expect(store.proofs.getProof('Beta')?.marketInfo).toBeUndefined()
  })

  it('default notify pushes already-proven rows with true decision; false/undecided not pushed; latest capture time is occurredAt', async () => {
    const { store } = setup(['Alpha', 'Beta', 'Gamma'])
    makeProven(store, 'Alpha')
    makeProven(store, 'Gamma')
    // 旧账本行（无 proof）不推；证明表无 proof 的也不推。
    store.insertNewTopics({ capturedAt: CAPTURED_AT, items: [{ slug: 'Legacy', topicTag: '#Legacy', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/Legacy', rank: 9 }] })
    store.applyNewTopicsMarketInfo([{ slug: 'Legacy', marketInfo: true }])
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => accepted())
    const result = await applyMarketInfoDecisionsAndNotify({
      store: ledgerStore(store),
      decisions: [{ slug: 'Alpha', marketInfo: true }, { slug: 'Gamma', marketInfo: true }, { slug: 'Beta', marketInfo: false }],
      capturedAt: CAPTURED_AT,
      submit,
      now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(result.state).toBe('submitted')
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0]
    expect(request.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 新上榜热点 2 条')
    expect(request.rendered?.['zh-CN']?.body).toContain('来源：CoinDesk · Evidence for Alpha.')
    expect(request.occurredAt).toBe(CAPTURED_AT)
    expect(store.listNewTopics().find(row => row.slug === 'Alpha')?.notifiedAt).toBe('2026-12-24T15:05:00.000Z')
    expect(store.listNewTopics().find(row => row.slug === 'Beta')?.notifiedAt).toBeUndefined()
    // 旧账本行 market_info 结论照写、但没有 proof 不推。
    expect(store.listNewTopics().find(row => row.slug === 'Legacy')?.proof).toBeUndefined()
    expect(store.proofs.getProof('Beta')).toMatchObject({ state: 'filtered' })
  })

  it('a repeated callback or fallback notify does not push the same topics twice; a failed submit is not retried', async () => {
    const { store } = setup(['Alpha'])
    makeProven(store, 'Alpha')
    const port = ledgerStore(store)
    const rejectedSubmit = vi.fn(async (): Promise<NotificationSubmitOutcome> => ({ kind: 'rejected', reason: 'copy-missing', message: 'missing' }))
    const first = await applyMarketInfoDecisionsAndNotify({
      store: port, decisions: [{ slug: 'Alpha', marketInfo: true }], capturedAt: CAPTURED_AT,
      submit: rejectedSubmit, now: () => '2026-12-24T15:05:00.000Z'
    })
    expect(first.state).toBe('not-accepted')
    expect(store.listNewTopics()[0]).toMatchObject({ marketInfo: true, pushAttemptedAt: '2026-12-24T15:05:00.000Z' })
    const submit = vi.fn(async (): Promise<NotificationSubmitOutcome> => accepted())
    const again = await applyMarketInfoDecisionsAndNotify({
      store: port, decisions: [{ slug: 'Alpha', marketInfo: true }], capturedAt: CAPTURED_AT,
      submit, now: () => '2026-12-24T15:35:00.000Z'
    })
    expect(again).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    const fallback = await notifyDecidedNewTopicsAfterMarketInfo({ store: port, capturedAt: CAPTURED_AT, submit })
    expect(fallback).toMatchObject({ state: 'skipped', reason: 'no-new-topics' })
    expect(submit).not.toHaveBeenCalled()
    expect(rejectedSubmit).toHaveBeenCalledTimes(1)
  })

  it('swallows ledger/store errors with a warn log so the classification batch keeps going', async () => {
    const { store } = setup(['Alpha'])
    const logs: unknown[][] = []
    const notify = createMarketInfoDecisionNotifier({
      store: { ...store, applyNewTopicsMarketInfo: () => { throw new Error('ledger-write-failed') } },
      now: () => '2026-12-24T15:05:00.000Z',
      log: (level, message, fields) => logs.push([level, message, fields])
    })
    await expect(notify([{ slug: 'Alpha', marketInfo: true }])).resolves.toBeUndefined()
    expect(logs[0]?.[0]).toBe('warn')
    expect(logs[0]?.[1]).toBe('Square hot topics market-info decision handling failed')
    expect(store.proofs.getProof('Alpha')?.marketInfo).toBeUndefined()
  })
})

describe('planSquareHotTopicsNewArrival', () => {
  it('lists at most 10 proven topics in rank order and derives batchKey from those selected', () => {
    const topics: SquareHotTopicsNewTopic[] = Array.from({ length: 12 }, (_, index) => ({
      slug: `slug-${index + 1}`,
      topicTag: `#Topic ${index + 1}`,
      topicUrl: `https://www.binance.com/zh-CN/square/hashtag/slug-${index + 1}`,
      rank: index + 1,
      discussingCount: index,
      proof: proofOf(`slug-${index + 1}`)
    })).reverse()
    const plan = planSquareHotTopicsNewArrival({ capturedAt: CAPTURED_AT, topics })
    expect(plan?.picked).toHaveLength(SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS)
    expect(plan?.picked.map((topic) => topic.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(plan?.batchKey).toBe(squareHotTopicsNewBatchKey(Array.from({ length: 10 }, (_, index) => `slug-${index + 1}`)))
    expect(plan?.body.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 新上榜热点 10 条')
  })

  it('drops topics without valid proof from selection, count and batchKey', () => {
    const topics: SquareHotTopicsNewTopic[] = [
      { slug: 'with-proof', topicTag: '#WithProof', topicUrl: 'https://www.binance.com/h/a', rank: 1, proof: proofOf('with-proof') },
      { slug: 'no-proof', topicTag: '#NoProof', topicUrl: 'https://www.binance.com/h/b', rank: 2 },
      { slug: 'bad-proof', topicTag: '#BadProof', topicUrl: 'https://www.binance.com/h/c', rank: 3, proof: { ...proofOf('bad-proof'), evidence: '  ' } }
    ]
    const plan = planSquareHotTopicsNewArrival({ capturedAt: CAPTURED_AT, topics })
    expect(plan?.picked.map(topic => topic.slug)).toEqual(['with-proof'])
    expect(plan?.batchKey).toBe(squareHotTopicsNewBatchKey(['with-proof']))
    expect(plan?.body.rendered?.['zh-CN']?.title).toBe('🐵 申猴 · 新上榜热点 1 条')
  })
})
