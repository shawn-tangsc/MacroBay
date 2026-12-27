import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createCandidateSchema } from './candidateSchema'
import { validityStateOf } from './candidateRead'
import { compareScoredCandidates } from './candidateOrder'
import { selectAutoPickCandidates } from './candidateAutoPick'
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

describe('§A82 候选池两池按新鲜总分倒序（PRD v38）', () => {
  const MAX = { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } as const
  const MID = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const
  const ZERO = { audience: 0, hook: 0, wallet: 0, timing: 0, source: 0, writable: 0 } as const
  const scored = (id: string, dims: Readonly<Record<string, number>>, enteredAt: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
    id, entered_at: enteredAt,
    score_total: Math.round(
      20 * dims.audience! / 5 + 20 * dims.hook! / 3 + 20 * dims.wallet! / 3
      + 25 * dims.timing! / 3 + 10 * dims.source! / 3 + 5 * dims.writable! / 3
    ),
    score_audience: dims.audience, score_hook: dims.hook, score_wallet: dims.wallet,
    score_timing: dims.timing, score_source: dims.source, score_writable: dims.writable,
    score_content_hash: 'hash-1', score_version: 3,
    ...extra
  })

  it('两池各自总分倒序；0 分有效在有分组；未评分/过期分排最后（新→旧→id）', () => {
    const { database, store } = seeded()
    insertCandidate(database, scored('m-100', MAX, NOW - 5 * HOUR))
    insertCandidate(database, scored('m-70', MID, NOW - 4 * HOUR))
    insertCandidate(database, scored('m-0', ZERO, NOW - 3 * HOUR))
    insertCandidate(database, { id: 'm-un-new', entered_at: NOW - HOUR })
    insertCandidate(database, { id: 'm-un-old', entered_at: NOW - 6 * HOUR })
    // 内容变了：旧分不新鲜 → 读口不返回分，落入未分组（按入池时间新→旧）。
    insertCandidate(database, scored('m-stale', MAX, NOW - 2 * HOUR, { score_content_hash: 'old-hash' }))
    // 过期候选不进池，不参与排序。
    insertCandidate(database, { ...scored('m-expired', MAX, NOW - 30 * 60_000), status: 'expired' })
    insertCandidate(database, { ...scored('v-100', MAX, NOW - 5 * HOUR), pool: 'view' })
    insertCandidate(database, { id: 'v-un', pool: 'view', entered_at: NOW - HOUR })

    const board = store.candidateBoard()
    expect(board.pools.material.items.map((row) => row.id)).toEqual([
      'm-100', 'm-70', 'm-0', 'm-un-new', 'm-stale', 'm-un-old'
    ])
    expect(board.pools.material.items.map((row) => row.score)).toEqual([100, 69, 0, undefined, undefined, undefined])
    expect(board.pools.material.counts).toEqual({ writable: 6, total: 6 })
    expect(board.pools.view.items.map((row) => row.id)).toEqual(['v-100', 'v-un'])
    expect(board.pools.view.counts).toEqual({ writable: 2, total: 2 })
    // 只读一池时顺序不变。
    expect(store.candidateBoard({ pool: 'view' }).pools.view.items.map((row) => row.id)).toEqual(['v-100', 'v-un'])
  })

  it('有分同分：读口按入池旧→新→id；比较器六维次序与按钮共用', () => {
    const { database, store } = seeded()
    insertCandidate(database, scored('t-older', MID, NOW - 8 * HOUR))
    insertCandidate(database, scored('t-newer', MID, NOW - 2 * HOUR))
    insertCandidate(database, scored('t-id-b', MID, NOW - HOUR))
    insertCandidate(database, scored('t-id-a', MID, NOW - HOUR))
    expect(store.candidateBoard().pools.material.items.map((row) => row.id)).toEqual([
      't-older', 't-newer', 't-id-a', 't-id-b'
    ])

    const row = (overrides: Readonly<Record<string, unknown>>): Record<string, unknown> => ({
      score_total: 69, entered_at: NOW, id: 'x', ...overrides
    })
    const rows = [
      row({ id: 'hook', score_hook: 3, score_audience: 1 }),
      row({ id: 'aud', score_hook: 2, score_audience: 5 }),
      row({ id: 'timing', score_hook: 2, score_audience: 4, score_timing: 3 }),
      row({ id: 'source', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 3 }),
      row({ id: 'wallet', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 3 }),
      row({ id: 'writable', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 2, score_writable: 3 }),
      row({ id: 'older', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 2, score_writable: 2, entered_at: NOW - 2 * HOUR }),
      row({ id: 'newer', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 2, score_writable: 2, entered_at: NOW - HOUR }),
      row({ id: 'id-b', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 2, score_writable: 2, entered_at: NOW }),
      row({ id: 'id-a', score_hook: 2, score_audience: 4, score_timing: 2, score_source: 2, score_wallet: 2, score_writable: 2, entered_at: NOW })
    ]
    expect([...rows].sort((a, b) => compareScoredCandidates(a, b, NOW)).map((entry) => entry.id)).toEqual([
      'hook', 'aud', 'timing', 'source', 'wallet', 'writable', 'older', 'newer', 'id-a', 'id-b'
    ])
  })
})


describe('§9.16 读口当前分：列表/详情/按钮同一来源', () => {
  const MAX = { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } as const
  const MID = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const
  const scored = (id: string, dims: Readonly<Record<string, number>>, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
    id, entered_at: NOW - 5 * HOUR,
    score_total: Math.round(
      20 * dims.audience! / 5 + 20 * dims.hook! / 3 + 20 * dims.wallet! / 3
      + 25 * dims.timing! / 3 + 10 * dims.source! / 3 + 5 * dims.writable! / 3
    ),
    score_audience: dims.audience, score_hook: dims.hook, score_wallet: dims.wallet,
    score_timing: dims.timing, score_source: dims.source, score_writable: dims.writable,
    score_content_hash: 'hash-1', score_version: 3, ...extra
  })
  const hotBoard = (items: readonly string[]) => ({
    state: 'available' as const, capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
    items: items.map((slug, index) => ({ slug, topicTag: `#${slug}`, topicUrl: `https://x/${slug}`, rank: index + 1 }))
  })

  it('列表行 score=当前总分并按当前分排序；详情给当前分与时效依据；存储静态分不改写', () => {
    const { database, store } = seeded()
    insertCandidate(database, scored('c-normal', MAX, { entered_at: NOW - 5 * HOUR }))
    insertCandidate(database, scored('c-window', MAX, { entered_at: NOW - 4 * HOUR, score_timing_until: NOW - 1 }))
    insertCandidate(database, scored('c-hot', MAX, { entered_at: NOW - 3 * HOUR, source_ref: 'square-hot-topic:slug-off' }))
    const board = store.candidateBoard(undefined, { hotBoard: hotBoard(['slug-on']) })
    expect(board.pools.material.items.map((row) => row.id)).toEqual(['c-normal', 'c-window', 'c-hot'])
    expect(board.pools.material.items.map((row) => row.score)).toEqual([100, 75, 75])
    // 存储静态分与 decision 快照不被读口改写。
    expect((database.prepare('select score_total, score_timing from we_media_candidate where id = ?').get('c-window') as Record<string, unknown>))
      .toMatchObject({ score_total: 100, score_timing: 3 })
    const detail = store.candidateDetail('c-window', { hotBoard: hotBoard(['slug-on']) })
    expect(detail).toMatchObject({
      scoreFresh: true,
      score: { total: 75, timing: 0, timingBase: 3, timingUntil: NOW - 1, timingState: 'window-expired' }
    })
    const hotDetail = store.candidateDetail('c-hot', { hotBoard: hotBoard(['slug-on']) })
    expect(hotDetail).toMatchObject({
      scoreFresh: true,
      score: { total: 75, timing: 0, timingBase: 3, timingState: 'off-board' }
    })
    // 榜不可核：热点保持初评档（不编 0、不假涨）。
    const unchecked = store.candidateBoard(undefined, {})
    expect(unchecked.pools.material.items.map((row) => row.id)).toEqual(['c-normal', 'c-hot', 'c-window'])
    expect(unchecked.pools.material.items.map((row) => row.score)).toEqual([100, 100, 75])
    expect(store.candidateDetail('c-hot', {})?.score).toMatchObject({ total: 100, timing: 3, timingState: 'unchecked' })
  })

  it('按钮按分选材用同一当前分与同一份榜：第一名＝两池列表第一张有分卡', () => {
    const { database, store } = seeded()
    insertCandidate(database, scored('m-normal', MAX, { entered_at: NOW - 5 * HOUR }))
    insertCandidate(database, scored('m-hot-off', MAX, { entered_at: NOW - 4 * HOUR, source_ref: 'square-hot-topic:slug-off' }))
    insertCandidate(database, { ...scored('v-mid', MID, { entered_at: NOW - 3 * HOUR }), pool: 'view' })
    const context = { hotBoard: hotBoard(['slug-on']) }
    const board = store.candidateBoard(undefined, context)
    const auto = selectAutoPickCandidates(database, NOW, context)
    expect(board.pools.material.items.map((row) => row.id)).toEqual(['m-normal', 'm-hot-off'])
    expect(board.pools.material.items[0]?.score).toBe(100)
    expect(board.pools.view.items[0]?.score).toBe(69)
    expect(auto.map((candidate) => candidate.id)).toEqual(['m-normal', 'm-hot-off', 'v-mid'])
    expect(auto[0]!.scoreTotal).toBe(100)
    // 当前分下按钮第一名与列表（两池各自第一张有分卡里当前分更高的那张）一致。
    const firstScored = [
      board.pools.material.items.find((row) => row.score !== undefined),
      board.pools.view.items.find((row) => row.score !== undefined)
    ].filter((row): row is NonNullable<typeof row> => row !== undefined)
    const best = [...firstScored].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0]
    expect(auto[0]!.id).toBe(best?.id)
  })

  it('§9.19 评分来源读口映射 recheck 为「重评」而不是 gate/backfill；旧版本分不给 score', () => {
    const { database, store } = seeded()
    insertCandidate(database, scored('c-recheck', MAX, { score_origin: 'recheck' }))
    insertCandidate(database, scored('c-old-version', MAX, { score_version: 1 }))
    expect(store.candidateDetail('c-recheck')).toMatchObject({
      scoreFresh: true, score: { origin: 'recheck', total: 100 }
    })
    expect(store.candidateDetail('c-old-version')).toMatchObject({ scoreFresh: false })
    expect(store.candidateDetail('c-old-version')?.score).toBeUndefined()
  })
})


describe('正在使用候选留在池内（picked，PRD v42）', () => {
  it('picked 挂未成帖在编单（或 picked_post_id 为空）进池；挂已发/已丢弃/used/expired 不进；不按 valid_until 过滤', () => {
    const { database, store } = seeded()
    store.openPost({ id: 'post-writing', at: NOW })
    store.createPost({ id: 'post-pub', originKind: 'reader', state: 'published' })
    store.createPost({ id: 'post-disc', originKind: 'reader', state: 'discarded' })
    insertCandidate(database, {
      id: 'c-inflight', status: 'picked', picked_post_id: null,
      validity_kind: 'duration', validity_hours: 24, valid_until: NOW - 1
    })
    insertCandidate(database, {
      id: 'c-writing', status: 'picked', picked_post_id: 'post-writing',
      validity_kind: 'duration', validity_hours: 24, valid_until: NOW - 1
    })
    insertCandidate(database, { id: 'c-pub', status: 'picked', picked_post_id: 'post-pub' })
    insertCandidate(database, { id: 'c-disc', status: 'picked', picked_post_id: 'post-disc' })
    insertCandidate(database, { id: 'c-used', status: 'used' })
    insertCandidate(database, { id: 'c-expired', status: 'expired' })
    insertCandidate(database, { id: 'c-pooled' })

    const board = store.candidateBoard()
    const ids = board.pools.material.items.map((row) => row.id)
    expect(new Set(ids)).toEqual(new Set(['c-inflight', 'c-writing', 'c-pooled']))
    expect(board.pools.material.items.find((row) => row.id === 'c-writing')).toMatchObject({
      status: 'picked', pickedPostId: 'post-writing'
    })
    expect(board.pools.material.counts).toEqual({ writable: 3, total: 3 })
    expect(board.pools.view.items).toEqual([])

    // 频道 A 同一条正在使用候选也命中 → 交给 pickCandidateDirect 后报 busy，不退回原始素材重复起单。
    store.createPost({ id: 'post-picked-src', originKind: 'reader', state: 'writing' })
    insertCandidate(database, {
      id: 'c-channel-picked', pool: 'material', source_kind: 'news', source_ref: 'news-x',
      status: 'picked', picked_post_id: 'post-picked-src'
    })
    expect(store.findChannelPoolCandidate({ itemId: 'news-x' })).toBe('c-channel-picked')
  })
})
