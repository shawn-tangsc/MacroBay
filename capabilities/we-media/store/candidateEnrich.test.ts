import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore, type PublishBoardStore } from './publishBoardStore'

const NOW = 20_000_000_000
const HOUR = 3_600_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

const baseSubmit = {
  pool: 'material' as const,
  contentKind: 'link' as const,
  text: '#话题（币安广场热榜第 1 名 · 浏览 1,000）',
  title: '#话题',
  url: 'https://www.binance.com/square/topic/a',
  providerKind: 'agent' as const,
  providerId: 'zodiac-monkey',
  providerLabel: '申猴',
  sourceKind: 'analysis' as const,
  sourceRef: 'square-hot-topic:topic-a',
  sourceLabel: '#话题',
  eventAt: NOW - HOUR,
  idempotencyKey: 'hot-topic:topic-a'
}

function submitted(store: PublishBoardStore, overrides: Partial<typeof baseSubmit> = {}): string {
  const result = store.submitCandidate({ ...baseSubmit, ...overrides })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function claim(database: DatabaseSync, id: string, sessionId = 'sess-1'): void {
  database.prepare(
    'update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1 where id = ?'
  ).run(sessionId, NOW, id)
}

function decisionCountOf(database: DatabaseSync, id: string): number {
  return Number((database.prepare('select count(*) as n from we_media_candidate_decision where candidate_id = ?').get(id) as { n: number }).n)
}

describe('候选窄写口 enrichCandidate（§13 后到解读补写）', () => {
  it('pending_gate/pooled 可补写 title/text/sourceLabel/eventAt/contentHash；不改 id/状态/decision/占用/picked', () => {
    const { database, store, state } = seeded()
    const pendingId = submitted(store)
    claim(database, pendingId, 'sess-pending')
    const before = rowOf(database, pendingId)
    const decisions = decisionCountOf(database, pendingId)
    const enrichedText = '#话题（币安广场热榜第 1 名 · 浏览 1,000）\n\n解读原话\n\n发帖理由'
    state.now = NOW + HOUR
    const result = store.enrichCandidate({
      idempotencyKey: 'hot-topic:topic-a',
      sourceRef: 'square-hot-topic:topic-a',
      text: enrichedText,
      title: '#话题（更新）',
      sourceLabel: '#话题（更新）',
      eventAt: state.now
    })
    expect(result).toEqual({ ok: true, id: pendingId, updated: true })
    const after = rowOf(database, pendingId)
    expect(after).toMatchObject({
      id: pendingId, status: 'pending_gate', gate_session_id: 'sess-pending',
      text: enrichedText, title: '#话题（更新）', source_label: '#话题（更新）', event_at: state.now
    })
    expect(after.content_hash).not.toBe(before.content_hash)
    expect(after.picked_post_id).toBeNull()
    expect(decisionCountOf(database, pendingId)).toBe(decisions)
    expect(Number(after.updated_at)).toBe(state.now)

    const pooledId = submitted(store, {
      idempotencyKey: 'hot-topic:pooled',
      sourceRef: 'square-hot-topic:pooled',
      title: '#话题-池',
      url: 'https://www.binance.com/square/topic/pooled'
    })
    claim(database, pooledId, 'sess-pooled')
    expect(store.decideCandidate({
      candidateId: pooledId, sessionId: 'sess-pooled', outcome: 'accept', canWrite: 'writable', validityKind: 'none'
    })).toEqual({ ok: true, status: 'pooled' })
    expect(store.enrichCandidate({ sourceRef: 'square-hot-topic:pooled', text: '再次补写' }))
      .toEqual({ ok: true, id: pooledId, updated: true })
    expect(rowOf(database, pooledId)).toMatchObject({ status: 'pooled', text: '再次补写' })
    expect(rowOf(database, pooledId).picked_post_id).toBeNull()
  })

  it('无变化不写；内容 hash 相同且 updated_at 不变；定位不到返回 not-found', () => {
    const { database, store, state } = seeded()
    const id = submitted(store)
    const before = rowOf(database, id)
    state.now = NOW + HOUR
    expect(store.enrichCandidate({
      idempotencyKey: 'hot-topic:topic-a',
      text: baseSubmit.text,
      title: baseSubmit.title,
      sourceLabel: baseSubmit.sourceLabel,
      eventAt: baseSubmit.eventAt
    })).toEqual({ ok: true, id, updated: false })
    expect(rowOf(database, id).content_hash).toBe(before.content_hash)
    expect(rowOf(database, id).updated_at).toBe(before.updated_at)
    expect(store.enrichCandidate({ idempotencyKey: 'no-such-key', text: 'x' }))
      .toEqual({ ok: false, reason: 'not-found' })
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:topic-a', sourceRef: 'square-hot-topic:other', text: 'x' }))
      .toEqual({ ok: false, reason: 'not-found' })
  })

  it('picked/used/discarded/expired/gate_failed/rejected 不补写、不新建', () => {
    const { database, store } = seeded()
    const statuses = ['picked', 'used', 'discarded', 'expired', 'gate_failed', 'rejected'] as const
    for (const status of statuses) {
      const key = `hot-topic:${status}`
      const id = submitted(store, {
        idempotencyKey: key,
        sourceRef: `square-hot-topic:${status}`,
        title: `#话题-${status}`,
        url: `https://www.binance.com/square/topic/${status}`
      })
      database.prepare('update we_media_candidate set status = ?, picked_post_id = ? where id = ?')
        .run(status, status === 'picked' ? 'post-1' : null, id)
      const before = rowOf(database, id)
      expect(store.enrichCandidate({ idempotencyKey: key, text: '不该写进去' }))
        .toEqual({ ok: false, reason: 'not-enrichable', currentStatus: status })
      const after = rowOf(database, id)
      expect(after.text).toBe(before.text)
      expect(after.content_hash).toBe(before.content_hash)
      expect(after.updated_at).toBe(before.updated_at)
      expect(after.status).toBe(status)
    }
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n))
      .toBe(statuses.length)
  })

  it('形状校验：至少一个定位字段与至少一个可改字段；超长正文与非法 eventAt 拒绝', () => {
    const { database, store } = seeded()
    const id = submitted(store)
    expect(store.enrichCandidate({ text: 'x' })).toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:topic-a' })).toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:topic-a', text: 'x'.repeat(20_001) }))
      .toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:topic-a', eventAt: Number.NaN }))
      .toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(rowOf(database, id).text).toBe(baseSubmit.text)
  })
})
