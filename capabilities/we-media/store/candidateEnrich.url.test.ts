import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore, type PublishBoardStore } from './publishBoardStore'
import { contentHashFrom } from './candidateWrite'

const NOW = 20_000_000_000

const baseSubmit = {
  pool: 'material' as const,
  contentKind: 'link' as const,
  text: '#话题（币安广场热榜第 1 名）',
  title: '#话题',
  url: 'https://www.binance.com/square/topic/a',
  providerKind: 'agent' as const,
  providerId: 'zodiac-monkey',
  providerLabel: '申猴',
  sourceKind: 'analysis' as const,
  sourceRef: 'square-hot-topic:topic-a',
  sourceLabel: '#话题',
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

describe('候选窄写口 enrichCandidate 同步更新 url（#85 旧候选补证）', () => {
  it('同时更新 text 与 url 并重算 content_hash；不改 id/sourceRef/idempotencyKey/sourceKind/providerId/status', () => {
    const database = new DatabaseSync(':memory:')
    const store = createPublishBoardStore(database, () => NOW)
    const id = submitted(store)
    const before = rowOf(database, id)
    const newUrl = 'https://www.coindesk.com/markets/btc-etf/'
    const newText = '#话题（币安广场热榜第 1 名）\n\n来源：CoinDesk · Bitcoin ETF inflows returned.'
    const result = store.enrichCandidate({ sourceRef: 'square-hot-topic:topic-a', text: newText, url: newUrl })
    expect(result).toEqual({ ok: true, id, updated: true })
    const after = rowOf(database, id)
    expect(after).toMatchObject({
      id, status: 'pending_gate', text: newText, url: newUrl,
      source_ref: 'square-hot-topic:topic-a', idempotency_key: 'hot-topic:topic-a',
      source_kind: 'analysis', provider_id: 'zodiac-monkey', pool: 'material'
    })
    expect(after.content_hash).not.toBe(before.content_hash)
    expect(after.content_hash).toBe(contentHashFrom({
      pool: 'material', contentKind: 'link', text: newText, title: '#话题', url: newUrl,
      imageRef: null, sourceKind: 'analysis', sourceRef: 'square-hot-topic:topic-a', sourceLabel: '#话题',
      userRequest: null, providerKind: 'agent', providerId: 'zodiac-monkey'
    }))
    // 只有 url 时也能补写（无 no-changes）
    const result2 = store.enrichCandidate({ sourceRef: 'square-hot-topic:topic-a', url: 'https://example.com/next' })
    expect(result2).toMatchObject({ ok: true, updated: true })
    expect(rowOf(database, id).url).toBe('https://example.com/next')
  })

  it('非法 url（非 http(s)）拒绝 invalid-shape，不改行；picked 仍拒绝、gate-in-flight 仍跳过', () => {
    const database = new DatabaseSync(':memory:')
    const store = createPublishBoardStore(database, () => NOW)
    const id = submitted(store)
    const before = rowOf(database, id)
    for (const url of ['ftp://example.com/a', 'javascript:alert(1)', '/relative', '']) {
      expect(store.enrichCandidate({ sourceRef: 'square-hot-topic:topic-a', url }), url)
        .toMatchObject({ ok: false, reason: 'invalid-shape' })
    }
    expect(rowOf(database, id)).toEqual(before)

    database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run('sess-1', id)
    expect(store.enrichCandidate({ sourceRef: 'square-hot-topic:topic-a', url: 'https://example.com/x' }))
      .toMatchObject({ ok: false, reason: 'not-enrichable', detail: 'gate-in-flight' })
    database.prepare('update we_media_candidate set gate_session_id = null, status = ? where id = ?').run('picked', id)
    expect(store.enrichCandidate({ sourceRef: 'square-hot-topic:topic-a', url: 'https://example.com/x' }))
      .toMatchObject({ ok: false, reason: 'not-enrichable' })
  })
})
