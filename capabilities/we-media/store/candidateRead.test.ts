import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createCandidateSchema } from './candidateSchema'
import { validityStateOf } from './candidateRead'
import { createPublishBoardStore } from './publishBoardStore'

const NOW = 10_000_000_000
const HOUR = 3_600_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  return { database, store }
}

function insertCandidate(database: DatabaseSync, overrides: Readonly<Record<string, unknown>> = {}): void {
  const row: Record<string, unknown> = {
    id: 'cand-1',
    pool: 'material',
    content_kind: 'text',
    text: '候选正文',
    source_kind: 'unknown',
    provider_kind: 'module',
    provider_id: 'module:news',
    provider_label: '新闻模块',
    entered_at: NOW - 5 * HOUR,
    created_at: NOW - 5 * HOUR,
    updated_at: NOW - 5 * HOUR,
    status: 'pooled',
    can_write: 'writable',
    validity_kind: 'none',
    content_hash: 'hash-1',
    ...overrides
  }
  const keys = Object.keys(row)
  database.prepare(`insert into we_media_candidate (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map((key) => row[key] as never))
}

function insertDecision(database: DatabaseSync, overrides: Readonly<Record<string, unknown>> = {}): void {
  const row: Record<string, unknown> = {
    candidate_id: 'cand-1',
    kind: 'gate',
    outcome: 'accept',
    can_write: 'writable',
    validity_kind: 'none',
    decided_by_kind: 'agent',
    decided_by: 'zodiac-snake',
    decided_at: NOW - HOUR,
    ...overrides
  }
  const keys = Object.keys(row)
  database.prepare(`insert into we_media_candidate_decision (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map((key) => row[key] as never))
}

describe('候选池表与只读读口（S2）', () => {
  it('原地加两表与四个索引；重复建表幂等；旧 publish_post 行仍能读', () => {
    const { database, store } = seeded()
    insertCandidate(database, { id: 'cand-check' })
    store.openPost({ id: 'post-old', at: NOW })
    createCandidateSchema(database)
    expect(store.getPost('post-old')?.postId).toBe('post-old')
    const tables = database.prepare("select name from sqlite_master where type='table' order by name").all()
      .map((row) => String((row as Record<string, unknown>).name))
    expect(tables).toEqual(expect.arrayContaining(['we_media_candidate', 'we_media_candidate_decision']))
    const indexes = database.prepare("select name from sqlite_master where type='index'").all()
      .map((row) => String((row as Record<string, unknown>).name))
    expect(indexes).toEqual(expect.arrayContaining([
      'we_media_candidate_pool_status', 'we_media_candidate_picked',
      'we_media_candidate_idempotency', 'we_media_candidate_valid_until'
    ]))
    expect(() => insertCandidate(database, { id: 'bad', status: 'nonsense' })).toThrow()
    expect(() => insertCandidate(database, { id: 'bad2', can_write: 'maybe' })).toThrow()
    expect(() => insertCandidate(database, { id: 'bad3', validity_kind: 'forever' })).toThrow()
  })

  it('池只返回 pooled 可写有效；rejected 不入库不进池（详情/判定留痕仍可查）；已过期/其它态不进池；counts 与 新→旧', () => {
    const { database, store } = seeded()
    insertCandidate(database, { id: 'c-ok-null', entered_at: NOW - 6 * HOUR })
    insertCandidate(database, { id: 'c-ok-duration', entered_at: NOW - 5 * HOUR, validity_kind: 'duration', validity_hours: 24, valid_until: NOW + 7 * HOUR, judged_at: NOW - HOUR })
    insertCandidate(database, { id: 'c-soon-duration', entered_at: NOW - 4 * HOUR, validity_kind: 'duration', validity_hours: 24, valid_until: NOW + 6 * HOUR, judged_at: NOW - HOUR })
    insertCandidate(database, { id: 'c-gone', entered_at: NOW - 3 * HOUR, validity_kind: 'duration', validity_hours: 24, valid_until: NOW, judged_at: NOW - 24 * HOUR })
    insertCandidate(database, { id: 'c-soon-release', entered_at: NOW - 2 * HOUR, validity_kind: 'until_next_release', valid_until: NOW + HOUR, judged_at: NOW - 4 * HOUR })
    insertCandidate(database, { id: 'c-reject', pool: 'view', entered_at: NOW - HOUR, status: 'rejected', can_write: 'unwritable', validity_kind: 'none', status_reason: '不写', source_kind: 'user', provider_kind: 'user', text: '' })
    insertCandidate(database, { id: 'c-picked', status: 'picked', entered_at: NOW - 30 * 60_000, picked_post_id: 'post-1' })
    insertCandidate(database, { id: 'c-used', status: 'used', entered_at: NOW - 25 * 60_000 })
    insertCandidate(database, { id: 'c-stale', status: 'expired', entered_at: NOW - 20 * 60_000 })
    insertCandidate(database, { id: 'c-discarded', status: 'discarded', entered_at: NOW - 15 * 60_000 })
    insertCandidate(database, { id: 'c-pending', status: 'pending_gate', entered_at: NOW - 10 * 60_000 })
    insertCandidate(database, { id: 'c-gate-failed', status: 'gate_failed', entered_at: NOW - 5 * 60_000, gate_last_error: 'timeout' })
    insertDecision(database, { candidate_id: 'c-ok-duration', decided_at: NOW - 1000, outcome: 'accept' })
    insertDecision(database, { candidate_id: 'c-reject', kind: 'gate', outcome: 'reject', can_write: 'unwritable', validity_kind: 'none', reason: '不写', decided_at: NOW - 500 })

    const board = store.candidateBoard()
    const material = board.pools.material
    expect(material.items.map((row) => row.id)).toEqual([
      'c-soon-release', 'c-soon-duration', 'c-ok-duration', 'c-ok-null'
    ])
    expect(material.items.map((row) => row.validityState)).toEqual(['soon', 'soon', 'ok', 'ok'])
    expect(material.items.every((row) => row.writable)).toBe(true)
    const soonDuration = material.items.find((row) => row.id === 'c-soon-duration')
    expect(soonDuration?.validityHours).toBe(24)
    expect(soonDuration?.validUntil).toBe(NOW + 6 * HOUR)

    const view = board.pools.view
    expect(view.items).toEqual([])
    expect(view.counts).toEqual({ writable: 0, total: 0 })
    expect(material.counts).toEqual({ writable: 4, total: 4 })
    // rejected 记录与判定理由仍在库/详情留痕（不删、不丢，只是不进候选池列表）。
    expect(store.candidateDetail('c-reject')).toMatchObject({
      status: 'rejected', canWrite: 'unwritable', statusReason: '不写',
      recentDecision: { kind: 'gate', outcome: 'reject', reason: '不写' }
    })

    expect(board.gateStrip.map((item) => item.id)).toEqual(['c-pending', 'c-gate-failed'])
    expect(board.gateStrip[1]).toMatchObject({ status: 'gate_failed', gateLastError: 'timeout' })
    expect(board.recentDecision).toMatchObject({ candidateId: 'c-reject', outcome: 'reject', reason: '不写' })
  })

  it('候选详情任意状态可查；来源未记录/读不到/已发帖分开；判定留痕带历史与最近一条', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-source', originKind: 'news', state: 'published', groupName: '发稿·13:44', now: NOW - 10 * HOUR })
    store.appendVersion({ postId: 'post-source', version: 1, title: '来源标题', bodyJson: '[]', bodyText: '来源正文', contentHash: 'h', origin: 'writer', editor: 'writer', now: NOW - 9 * HOUR })
    insertCandidate(database, { id: 'c-used', status: 'used', source_kind: 'published', source_ref: 'post-source', entered_at: NOW - 3 * HOUR })
    insertCandidate(database, { id: 'c-absent', source_kind: 'unknown', entered_at: NOW - 2 * HOUR })
    insertCandidate(database, { id: 'c-unavailable', source_kind: 'published', source_ref: 'missing-post', entered_at: NOW - HOUR })
    insertCandidate(database, { id: 'c-expired', status: 'pooled', validity_kind: 'duration', validity_hours: 1, valid_until: NOW - 1, entered_at: NOW - 4 * HOUR })
    insertDecision(database, { candidate_id: 'c-used', kind: 'gate', outcome: 'accept', decided_at: NOW - 3 * HOUR })
    insertDecision(database, { candidate_id: 'c-used', kind: 'used', to_status: 'used', decided_at: NOW - HOUR })

    expect(store.candidateDetail('c-used')).toMatchObject({
      sourceState: 'ok', status: 'used', validityState: 'ok',
      sourcePost: { postId: 'post-source', title: '来源标题', bodyText: '来源正文', groupName: '发稿·13:44' }
    })
    const used = store.candidateDetail('c-used')!
    expect(used.decisions.map((entry) => entry.kind)).toEqual(['gate', 'used'])
    expect(used.recentDecision?.kind).toBe('used')
    expect(store.candidateDetail('c-absent')?.sourceState).toBe('absent')
    expect(store.candidateDetail('c-unavailable')?.sourceState).toBe('unavailable')
    expect(store.candidateDetail('c-expired')).toMatchObject({ validityState: 'gone', writable: false })
    expect(store.candidateDetail('missing')).toBeNull()
  })

  it('validityState 派生：duration 用 hours、until_next_release 用 valid_until-judged_at、none 恒 ok；剩余不足 1/4 才 soon', () => {
    expect(validityStateOf({ canWrite: 'unwritable', validityKind: 'none' }, NOW)).toBe('not_stored')
    const duration = { canWrite: 'writable' as const, validityKind: 'duration' as const, validityHours: 24, judgedAt: NOW - HOUR }
    expect(validityStateOf({ ...duration, validUntil: NOW + 6 * HOUR }, NOW)).toBe('soon')
    expect(validityStateOf({ ...duration, validUntil: NOW + 6 * HOUR + 1 }, NOW)).toBe('ok')
    expect(validityStateOf({ ...duration, validUntil: NOW }, NOW)).toBe('gone')
    const release = { canWrite: 'writable' as const, validityKind: 'until_next_release' as const, judgedAt: NOW - 4 * HOUR }
    expect(validityStateOf({ ...release, validUntil: NOW + HOUR }, NOW)).toBe('soon')
    expect(validityStateOf({ ...release, validUntil: NOW + 2 * HOUR }, NOW)).toBe('ok')
    expect(validityStateOf({ ...release, validUntil: NOW - 1 }, NOW)).toBe('gone')
    expect(validityStateOf({ canWrite: 'writable', validityKind: 'none', judgedAt: NOW - 100 * HOUR }, NOW)).toBe('ok')
  })

  it('sourceState：board 行与 detail 同源（label→ok；published 查到→ok+sourcePost；published 查不到/非 published 仅 ref→unavailable；无 label 无 ref→absent）', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-source', originKind: 'news', state: 'published', now: NOW - 10 * HOUR })
    store.appendVersion({ postId: 'post-source', version: 1, title: '来源标题', bodyJson: '[]', bodyText: '来源正文', contentHash: 'h', origin: 'writer', editor: 'writer', now: NOW - 9 * HOUR })
    insertCandidate(database, { id: 'c-label', source_kind: 'external', source_label: 'Binance' })
    insertCandidate(database, { id: 'c-pub-ok', source_kind: 'published', source_ref: 'post-source' })
    insertCandidate(database, { id: 'c-pub-missing', source_kind: 'published', source_ref: 'missing-post' })
    insertCandidate(database, { id: 'c-ref-only', source_kind: 'news', source_ref: 'news-1' })
    insertCandidate(database, { id: 'c-absent' })
    insertCandidate(database, { id: 'c-pub-label', source_kind: 'published', source_ref: 'missing-post', source_label: '记录来源' })
    const boardById = new Map(store.candidateBoard().pools.material.items.map((row) => [row.id, row]))
    const expected = {
      'c-label': 'ok',
      'c-pub-ok': 'ok',
      'c-pub-missing': 'unavailable',
      'c-ref-only': 'unavailable',
      'c-absent': 'absent',
      'c-pub-label': 'ok'
    } as const
    for (const [id, state] of Object.entries(expected)) {
      expect(boardById.get(id)?.sourceState, id).toBe(state)
      expect(store.candidateDetail(id)?.sourceState, id).toBe(state)
    }
    expect(store.candidateDetail('c-pub-ok')?.sourcePost?.title).toBe('来源标题')
    expect(store.candidateDetail('c-pub-missing')?.sourcePost).toBeUndefined()
  })
})
