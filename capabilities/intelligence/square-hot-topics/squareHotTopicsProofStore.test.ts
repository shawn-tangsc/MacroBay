import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import {
  CREATE_HOT_TOPIC_NEW_TABLE_SQL,
  createSquareHotTopicsProofStore,
  ensureSquareHotTopicsProofSchema
} from './squareHotTopicsProofStore'

const NOW = '2026-12-26T02:00:00.000Z'

function store() {
  const db = new DatabaseSync(':memory:')
  db.exec(CREATE_HOT_TOPIC_NEW_TABLE_SQL)
  ensureSquareHotTopicsProofSchema(db)
  return { db, proofStore: createSquareHotTopicsProofStore(db) }
}

const topic = {
  slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: 'https://www.binance.com/en/square/hashtag/BTC',
  rank: 1, discussingCount: 12345, firstSeenAt: '2026-12-26T01:00:00.000Z'
}

describe('square_hot_topic_proof 存储（新内部证明表）', () => {
  it('建表幂等；采集 seed 只建 pending、重复不覆盖已有证明', () => {
    const { db, proofStore } = store()
    ensureSquareHotTopicsProofSchema(db)
    expect(proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])).toBe(1)
    expect(proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])).toBe(0)
    const pending = proofStore.getProof('btc-etf')!
    expect(pending).toMatchObject({
      slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: topic.topicUrl, rank: 1, discussingCount: 12345,
      firstSeenAt: topic.firstSeenAt, state: 'pending', attempts: 0, updatedAt: NOW
    })
    proofStore.saveProof({
      ...pending, state: 'unproven', attempts: 1, lastAttemptAt: NOW, lastErrorCode: 'none', updatedAt: NOW
    })
    proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])
    expect(proofStore.getProof('btc-etf')?.state).toBe('unproven')
  })

  it('market-info：false → filtered；true → market_info=1 保持 pending；未判不改', () => {
    const { proofStore } = store()
    proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])
    const base = proofStore.getProof('btc-etf')!
    proofStore.saveProof({ ...base, updatedAt: NOW })
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: undefined }])
    expect(proofStore.getProof('btc-etf')?.marketInfo).toBeUndefined()
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: false }])
    expect(proofStore.getProof('btc-etf')).toMatchObject({ marketInfo: false, state: 'filtered' })
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: true }])
    expect(proofStore.getProof('btc-etf')).toMatchObject({ marketInfo: true, state: 'filtered' })

    const { proofStore: second } = store()
    second.seedPendingOnCapture([{ ...topic, slug: 'eth', capturedAt: NOW }])
    second.applyMarketInfo([{ slug: 'eth', marketInfo: true }])
    expect(second.getProof('eth')).toMatchObject({ marketInfo: true, state: 'pending' })
  })

  it('到期查询：只挑 market_info=1 且 pending 或 unavailable 未满 3 次且到 next_attempt_at；遵守上限与顺序', () => {
    const { proofStore } = store()
    const items = Array.from({ length: 12 }, (_, index) => ({
      ...topic, slug: `topic-${index}`, rank: index + 1,
      firstSeenAt: `2026-12-26T01:${String(index).padStart(2, '0')}:00.000Z`
    }))
    proofStore.seedPendingOnCapture(items.map(item => ({ ...item, capturedAt: NOW })))
    const all = proofStore.listProofs()
    for (const record of all) proofStore.saveProof({ ...record, marketInfo: true, updatedAt: NOW })
    // 最后一条未判 market_info → 不挑
    proofStore.saveProof({ ...proofStore.getProof('topic-11')!, marketInfo: undefined, updatedAt: NOW })
    // 一条未来退避、一条满 3 次、一条 proven
    proofStore.saveProof({ ...proofStore.getProof('topic-0')!, state: 'unavailable', attempts: 1, nextAttemptAt: '2026-12-26T03:00:00.000Z', updatedAt: NOW })
    proofStore.saveProof({ ...proofStore.getProof('topic-1')!, state: 'unavailable', attempts: 3, nextAttemptAt: '2026-12-26T01:00:00.000Z', updatedAt: NOW })
    proofStore.saveProof({ ...proofStore.getProof('topic-2')!, state: 'proven', attempts: 1, eligible: true, updatedAt: NOW })
    const due = proofStore.listProofsDue({ now: NOW, limit: 10 })
    expect(due.map(record => record.slug)).toEqual([
      'topic-3', 'topic-4', 'topic-5', 'topic-6', 'topic-7', 'topic-8', 'topic-9', 'topic-10'
    ])
    const later = proofStore.listProofsDue({ now: '2026-12-26T03:00:00.000Z', limit: 5 })
    expect(later.map(record => record.slug)).toContain('topic-0')
    expect(later.every(record => record.slug !== 'topic-1' && record.slug !== 'topic-2' && record.slug !== 'topic-11')).toBe(true)
  })

  it('旧账本行 seed：只补 market_info=1、未推、24h 内、无 proof 的行；已有 proof 不覆盖；带 backfill_run_id', () => {
    const { db, proofStore } = store()
    const insert = db.prepare(`
      insert into square_hot_topic_new
        (slug, topic_tag, topic_url, rank, discussing_count, market_info, first_captured_at, notified_at, push_attempted_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    insert.run('old-ok', '#旧1', 'https://www.binance.com/h/old-ok', 2, 100, 1, '2026-12-25T12:00:00.000Z', null, null)
    insert.run('old-attempted', '#旧2', 'https://www.binance.com/h/old-attempted', 3, 200, 1, '2026-12-25T12:05:00.000Z', null, '2026-12-25T13:00:00.000Z')
    insert.run('old-notified', '#旧3', 'https://www.binance.com/h/old-notified', 4, 300, 1, '2026-12-25T12:10:00.000Z', '2026-12-25T13:00:00.000Z', null)
    insert.run('old-stale', '#旧4', 'https://www.binance.com/h/old-stale', 5, 400, 1, '2026-12-20T00:00:00.000Z', null, null)
    insert.run('old-false', '#旧5', 'https://www.binance.com/h/old-false', 6, 500, 0, '2026-12-25T12:15:00.000Z', null, null)
    const seeded = proofStore.seedLegacyLedgerProofs({ now: NOW, runId: 'legacy-run-1' })
    expect(seeded).toBe(2)
    expect(proofStore.getProof('old-ok')).toMatchObject({
      state: 'pending', marketInfo: true, topicTag: '#旧1', rank: 2, discussingCount: 100,
      firstSeenAt: '2026-12-25T12:00:00.000Z', backfillRunId: 'legacy-run-1'
    })
    expect(proofStore.getProof('old-attempted')).toMatchObject({ state: 'pending', marketInfo: true })
    expect(proofStore.getProof('old-notified')).toBeUndefined()
    expect(proofStore.getProof('old-stale')).toBeUndefined()
    expect(proofStore.getProof('old-false')).toBeUndefined()
    expect(proofStore.seedLegacyLedgerProofs({ now: NOW, runId: 'legacy-run-2' })).toBe(0)
  })

  it('原子 claim/lease：同一 slug 同时只有一个 runner 拿到；保存仅认自己 token，旧 token 不覆盖在飞结果', () => {
    const { proofStore } = store()
    proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: true }], NOW)
    const claim1 = proofStore.claimProofForAttempt('btc-etf', { token: 'token-1', now: NOW, leaseMs: 60_000 })
    expect(claim1).toMatchObject({ slug: 'btc-etf', claimToken: 'token-1', state: 'pending' })
    expect(proofStore.claimProofForAttempt('btc-etf', { token: 'token-2', now: NOW, leaseMs: 60_000 })).toBeUndefined()
    const staleWrite = { ...claim1!, state: 'proven' as const, attempts: 1, updatedAt: NOW }
    expect(proofStore.saveProofIfClaimed(staleWrite, 'token-2')).toBe(false)
    expect(proofStore.getProof('btc-etf')).toMatchObject({ state: 'pending', claimToken: 'token-1' })
    expect(proofStore.saveProofIfClaimed(staleWrite, 'token-1')).toBe(true)
    expect(proofStore.getProof('btc-etf')).toMatchObject({ state: 'proven', attempts: 1 })
    expect(proofStore.getProof('btc-etf')?.claimToken).toBeUndefined()
  })

  it('claim 到期后可被新 runner 接管；旧 runner 的迟到结果被拒绝，不覆盖新 claim', () => {
    const { proofStore } = store()
    proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: true }], NOW)
    const first = proofStore.claimProofForAttempt('btc-etf', { token: 'old', now: '2026-12-26T02:00:00.000Z', leaseMs: 1_000 })!
    const second = proofStore.claimProofForAttempt('btc-etf', { token: 'new', now: '2026-12-26T02:00:02.000Z', leaseMs: 60_000 })
    expect(second).toMatchObject({ claimToken: 'new', state: 'pending' })
    expect(proofStore.saveProofIfClaimed({ ...first, state: 'unproven' as const, attempts: 1, updatedAt: NOW }, 'old')).toBe(false)
    expect(proofStore.getProof('btc-etf')).toMatchObject({ state: 'pending', claimToken: 'new' })
    expect(proofStore.saveProofIfClaimed({ ...second!, state: 'unproven' as const, attempts: 1, updatedAt: '2026-12-26T02:00:02.000Z' }, 'new')).toBe(true)
    expect(proofStore.getProof('btc-etf')).toMatchObject({ state: 'unproven' })
    expect(proofStore.getProof('btc-etf')?.claimToken).toBeUndefined()
  })

  it('market_info 非 1 的 pending 不被 claim；到期/未到期规则沿用', () => {
    const { proofStore } = store()
    proofStore.seedPendingOnCapture([{ ...topic, capturedAt: NOW }])
    expect(proofStore.claimProofForAttempt('btc-etf', { token: 't', now: NOW, leaseMs: 1_000 })).toBeUndefined()
    proofStore.applyMarketInfo([{ slug: 'btc-etf', marketInfo: true }], NOW)
    proofStore.saveProof({ ...proofStore.getProof('btc-etf')!, state: 'unavailable', attempts: 1, nextAttemptAt: '2026-12-26T03:00:00.000Z', updatedAt: NOW })
    expect(proofStore.claimProofForAttempt('btc-etf', { token: 't', now: NOW, leaseMs: 1_000 })).toBeUndefined()
    expect(proofStore.claimProofForAttempt('btc-etf', { token: 't', now: '2026-12-26T03:00:00.000Z', leaseMs: 1_000 })).toMatchObject({ claimToken: 't' })
  })
})
