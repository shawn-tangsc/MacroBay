import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateSourceKind, CandidateStatus, CandidateValidityState } from '../contracts/candidate'
import { readCandidateBoard } from './candidateRead'

/** 一次性挑选凭据：30 分钟有效、未用可复用、用掉即失效。 */
export const CANDIDATE_PICK_PASS_TTL_MS = 30 * 60_000

export type CandidatePickPassReason = 'pass-missing' | 'pass-used' | 'pass-expired'
export type CandidatePickMoveFailure =
  | CandidatePickPassReason
  | 'candidate-not-eligible'
  | 'candidate-conflict'
  | 'material-unusable'
  | 'view-unusable'

export type CandidatePickIssue = Readonly<{
  pass: string
  createdAt: number
  expiresAt: number
  reused: boolean
  /** 本次 claim 是否唯一叫醒者：已有 user-button 在途 pass 复用为 false（job 必须 no-op）。 */
  wakeOwner: boolean
  /** pass 行的非秘密单调标识（SQLite rowid），用于唤醒幂等键；不含凭据本体。 */
  wakeId: number
}>

export type CandidatePickableItem = Readonly<{
  id: string
  pool: CandidatePool
  text: string
  title?: string
  url?: string
  providerLabel: string
  validityState: CandidateValidityState
  enteredAt: number
}>

export type CandidatePickableResult =
  | Readonly<{
      ok: true
      items: readonly CandidatePickableItem[]
      counts: Readonly<{ material: number; view: number }>
    }>
  | Readonly<{ ok: false; reason: CandidatePickPassReason }>

export type CandidatePickRole = 'primary' | 'supplementary' | 'view'

export type PickedCandidateSource = Readonly<{
  id: string
  role: CandidatePickRole
  pool: CandidatePool
  title?: string
  text: string
  url?: string
  sourceKind: CandidateSourceKind
  sourceRef?: string
  sourcePublishedAt?: number
  userRequest?: string
}>

export type CandidatePickMoveInput = Readonly<{
  pickPass: string
  primaryMaterialId?: string
  supplementaryMaterialIds?: readonly string[]
  primaryViewId?: string
}>

export type CandidatePickMoveResult =
  | Readonly<{ ok: true; pass: string; candidates: readonly PickedCandidateSource[] }>
  | Readonly<{ ok: false; reason: CandidatePickMoveFailure; detail?: string }>

type PassRow = { pass: string; created_at: number; expires_at: number; used_at: number | null }

type CandidateRow = {
  id: string
  pool: string
  status: string
  can_write: string
  valid_until: number | null
  text: string
  title: string | null
  url: string | null
  source_kind: string
  source_ref: string | null
  source_published_at: number | null
  user_request: string | null
}

const CANDIDATE_COLUMNS_SQL = `
  id, pool, status, can_write, valid_until, text, title, url,
  source_kind, source_ref, source_published_at, user_request
`

function textOf(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function numberOrUndefined(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function rollback(database: DatabaseSync): void {
  try {
    database.exec('rollback')
  } catch {
    // 事务已结束（例如触发器自动回滚）时忽略；错误仍由调用方上抛。
  }
}

function passFailureOf(database: DatabaseSync, pass: string, nowMs: number): PassRow | CandidatePickPassReason {
  const row = database.prepare(
    `select pass, created_at, expires_at, used_at from we_media_candidate_pick_pass where pass = ?`
  ).get(pass) as PassRow | undefined
  if (row === undefined) return 'pass-missing'
  if (row.used_at !== null) return 'pass-used'
  if (row.expires_at <= nowMs) return 'pass-expired'
  return row
}

/** 只读校验 pickPass（list/context 等不改状态的读口共用）：合法返回 undefined，否则具名原因。 */
export function checkPickPass(database: DatabaseSync, pass: string, nowMs: number): CandidatePickPassReason | undefined {
  const checked = passFailureOf(database, pass, nowMs)
  return typeof checked === 'string' ? checked : undefined
}

/** 已有未用且未过期的 pass 就复用，否则随机生成一条并写表（trigger 记来源）。 */
export function issueOrReusePickPass(
  database: DatabaseSync,
  input: Readonly<{ trigger: string; ttlMs?: number }>,
  nowMs: number
): CandidatePickIssue {
  const ttlMs = input.ttlMs ?? CANDIDATE_PICK_PASS_TTL_MS
  database.exec('begin immediate')
  try {
    const existing = database.prepare(
      `select rowid as rowid, pass, "trigger" as trigger, created_at, expires_at from we_media_candidate_pick_pass
        where used_at is null and expires_at > ?
        order by created_at asc, pass asc limit 1`
    ).get(nowMs) as Readonly<{ rowid: number; pass: string; trigger: string; created_at: number; expires_at: number }> | undefined
    if (existing !== undefined) {
      // 复用 gate-accept 的旧 pass 被用户点击采用时，trigger 升为 user-button（不降级）。
      if (input.trigger === 'user-button') {
        database.prepare(`update we_media_candidate_pick_pass set "trigger" = 'user-button' where pass = ?`).run(existing.pass)
      }
      // 事务内 claim：已有 user-button 在途 pass 时，只有原 wake 发起者能叫醒/失败清理；其余 job no-op。
      const wakeOwner = !(input.trigger === 'user-button' && existing.trigger === 'user-button')
      database.exec('commit')
      return Object.freeze({
        pass: existing.pass, createdAt: existing.created_at, expiresAt: existing.expires_at,
        reused: true, wakeOwner, wakeId: Number(existing.rowid)
      })
    }
    const pass = `pick-${randomUUID()}`
    const expiresAt = nowMs + ttlMs
    const inserted = database.prepare(
      `insert into we_media_candidate_pick_pass (pass, created_at, expires_at, used_at, "trigger")
       values (?, ?, ?, null, ?)`
    ).run(pass, nowMs, expiresAt, input.trigger)
    database.exec('commit')
    return Object.freeze({
      pass, createdAt: nowMs, expiresAt, reused: false, wakeOwner: true, wakeId: Number(inserted.lastInsertRowid)
    })
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 当前未用未过期的 pickPass（挑 oldest；与 issueOrReuse 同一顺序）；没有返回 undefined。 */
export function activePickPass(
  database: DatabaseSync,
  nowMs: number
): Readonly<{ pass: string; trigger: string; createdAt: number; expiresAt: number }> | undefined {
  const row = database.prepare(
    `select pass, "trigger" as trigger, created_at, expires_at from we_media_candidate_pick_pass
      where used_at is null and expires_at > ?
      order by created_at asc, pass asc limit 1`
  ).get(nowMs) as Readonly<{ pass: string; trigger: string; created_at: number; expires_at: number }> | undefined
  if (row === undefined) return undefined
  return Object.freeze({
    pass: row.pass, trigger: row.trigger, createdAt: row.created_at, expiresAt: row.expires_at
  })
}

/** 作废一条未用 pass（叫醒失败时释放 user-button 在途凭据，让用户下次点击可重新发起）。 */
export function invalidatePickPass(database: DatabaseSync, pass: string, nowMs: number): boolean {
  const result = database.prepare(
    'update we_media_candidate_pick_pass set used_at = ? where pass = ? and used_at is null'
  ).run(nowMs, pass)
  return Number(result.changes ?? 0) > 0
}

/** 凭 pass 列出两池可挑候选（pooled + writable + 未过期）；凭据不合法返回具名原因。 */
export function listPickableCandidates(
  database: DatabaseSync,
  pass: string,
  nowMs: number
): CandidatePickableResult {
  const checked = passFailureOf(database, pass, nowMs)
  if (typeof checked === 'string') return Object.freeze({ ok: false, reason: checked })
  const board = readCandidateBoard(database, {}, nowMs)
  const items: CandidatePickableItem[] = []
  for (const pool of ['material', 'view'] as const) {
    for (const row of board.pools[pool].items) {
      if (row.status !== 'pooled' || !row.writable) continue
      items.push(Object.freeze({
        id: row.id,
        pool: row.pool,
        text: row.text,
        ...(row.title === undefined ? {} : { title: row.title }),
        ...(row.url === undefined ? {} : { url: row.url }),
        providerLabel: row.providerLabel,
        validityState: row.validityState,
        enteredAt: row.enteredAt
      }))
    }
  }
  return Object.freeze({
    ok: true,
    items: Object.freeze(items),
    counts: Object.freeze({
      material: items.filter((item) => item.pool === 'material').length,
      view: items.filter((item) => item.pool === 'view').length
    })
  })
}

/** 池里可挑条数（给挑选作业写唤醒消息用；不返回 pass）。 */
export function pickableCounts(
  database: DatabaseSync,
  nowMs: number
): Readonly<{ material: number; view: number }> {
  const board = readCandidateBoard(database, {}, nowMs)
  const count = (pool: CandidatePool): number =>
    board.pools[pool].items.filter((row) => row.status === 'pooled' && row.writable).length
  return Object.freeze({ material: count('material'), view: count('view') })
}

/** 可作主内容的可挑数（pooled+writable+未过期且有正文或链接；纯图/空不计）。 */
export function pickableMainCounts(
  database: DatabaseSync,
  nowMs: number
): Readonly<{ material: number; view: number }> {
  const board = readCandidateBoard(database, {}, nowMs)
  const usable = (row: { text: string; url?: string }): boolean =>
    row.text.trim() !== '' || (row.url ?? '').trim() !== ''
  const count = (pool: CandidatePool): number =>
    board.pools[pool].items.filter((row) => row.status === 'pooled' && row.writable && usable(row)).length
  return Object.freeze({ material: count('material'), view: count('view') })
}

function candidateNotEligible(database: DatabaseSync, detail?: string): CandidatePickMoveResult {
  rollback(database)
  return Object.freeze({ ok: false, reason: 'candidate-not-eligible', ...(detail === undefined ? {} : { detail }) })
}

/**
 * 挑选 + 消耗凭据同一事务：CAS 标记 pass 已用、逐条 CAS pooled→picked（写 picked_by/picked_at/decision pick）。
 * 校验任一候选不合格就整体回滚，不跳过、不部分选中。纯图片素材（无正文也无链接）拒为 material-unusable。
 */
export function pickCandidates(
  database: DatabaseSync,
  input: CandidatePickMoveInput,
  nowMs: number
): CandidatePickMoveResult {
  const supplements = (input.supplementaryMaterialIds ?? []).map((id) => (
    { id, role: 'supplementary' as const, pool: 'material' as const }
  ))
  const view = input.primaryViewId === undefined
    ? []
    : [{ id: input.primaryViewId, role: 'view' as const, pool: 'view' as const }]
  const selections: Array<Readonly<{ id: string; role: CandidatePickRole; pool: CandidatePool }>> =
    input.primaryMaterialId !== undefined
      ? [
          { id: input.primaryMaterialId, role: 'primary' as const, pool: 'material' as const },
          ...supplements,
          ...view
        ]
      : input.primaryViewId !== undefined
        ? [
            { id: input.primaryViewId, role: 'primary' as const, pool: 'view' as const },
            ...supplements
          ]
        : []
  if (selections.length === 0) {
    return Object.freeze({ ok: false, reason: 'candidate-not-eligible', detail: 'primary-required' })
  }
  database.exec('begin immediate')
  try {
    const checked = passFailureOf(database, input.pickPass, nowMs)
    if (typeof checked === 'string') {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: checked })
    }
    const seen = new Set<string>()
    const rows: Array<Readonly<{ selection: typeof selections[number]; row: CandidateRow }>> = []
    for (const selection of selections) {
      if (seen.has(selection.id)) return candidateNotEligible(database, selection.id)
      seen.add(selection.id)
      const row = database.prepare(
        `select ${CANDIDATE_COLUMNS_SQL} from we_media_candidate where id = ?`
      ).get(selection.id) as CandidateRow | undefined
      if (row === undefined || row.pool !== selection.pool) return candidateNotEligible(database, selection.id)
      if (row.status !== 'pooled' || row.can_write !== 'writable') return candidateNotEligible(database, selection.id)
      if (row.valid_until !== null && row.valid_until <= nowMs) return candidateNotEligible(database, selection.id)
      if (selection.pool === 'material' && row.text.trim() === '' && textOf(row.url) === undefined) {
        rollback(database)
        return Object.freeze({ ok: false, reason: 'material-unusable', detail: selection.id })
      }
      if (selection.pool === 'view' && row.text.trim() === '' && textOf(row.url) === undefined) {
        rollback(database)
        return Object.freeze({ ok: false, reason: 'view-unusable', detail: selection.id })
      }
      rows.push({ selection, row })
    }
    const used = database.prepare(
      `update we_media_candidate_pick_pass set used_at = ?
        where pass = ? and used_at is null and expires_at > ?`
    ).run(nowMs, input.pickPass, nowMs)
    if (Number(used.changes) !== 1) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'pass-used' })
    }
    const move = database.prepare(
      `update we_media_candidate
          set status = 'picked', picked_by = 'zodiac-snake', picked_at = ?, picked_post_id = null, updated_at = ?
        where id = ? and status = 'pooled' and can_write = 'writable'
          and (valid_until is null or valid_until > ?)`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'pick', 'pooled', 'picked', 'picked', 'agent', 'zodiac-snake', ?)`
    )
    for (const { selection } of rows) {
      const changed = move.run(nowMs, nowMs, selection.id, nowMs)
      if (Number(changed.changes) !== 1) {
        database.exec('rollback')
        return Object.freeze({ ok: false, reason: 'candidate-conflict', detail: selection.id })
      }
      decision.run(selection.id, nowMs)
    }
    database.exec('commit')
    const candidates = rows.map(({ selection, row }): PickedCandidateSource => Object.freeze({
      id: row.id,
      role: selection.role,
      pool: row.pool as CandidatePool,
      text: row.text,
      ...(textOf(row.title) === undefined ? {} : { title: String(row.title) }),
      ...(textOf(row.url) === undefined ? {} : { url: String(row.url) }),
      sourceKind: row.source_kind as CandidateSourceKind,
      ...(textOf(row.source_ref) === undefined ? {} : { sourceRef: String(row.source_ref) }),
      ...(numberOrUndefined(row.source_published_at) === undefined ? {} : { sourcePublishedAt: row.source_published_at! }),
      ...(textOf(row.user_request) === undefined ? {} : { userRequest: String(row.user_request) })
    }))
    return Object.freeze({ ok: true, pass: input.pickPass, candidates: Object.freeze(candidates) })
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 起单成功（onStart 拿到单号后）：把这一单挑中的候选关联到 picked_post_id（幂等）。 */
export function attachPickedPost(database: DatabaseSync, postId: string, candidateIds: readonly string[], nowMs: number): number {
  database.exec('begin immediate')
  try {
    const update = database.prepare(
      `update we_media_candidate set picked_post_id = ?, updated_at = ?
        where id = ? and status = 'picked' and (picked_post_id is null or picked_post_id = ?)`
    )
    let changed = 0
    for (const id of candidateIds) {
      const result = update.run(postId, nowMs, id, postId)
      changed += Number(result.changes)
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 成帖（发布成功 hook）：picked_post_id 指向这一单的候选 → used + used_at + decision(used, system)。 */
export function markCandidatesUsedByPost(database: DatabaseSync, postId: string, nowMs: number): number {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id from we_media_candidate where status = 'picked' and picked_post_id = ?`
    ).all(postId) as unknown as ReadonlyArray<{ id: string }>
    const update = database.prepare(
      `update we_media_candidate
          set status = 'used', used_at = coalesce(used_at, ?), status_at = ?, updated_at = ?
        where id = ? and status = 'picked'`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'used', 'picked', 'used', 'used', 'system', 'post-published', ?)`
    )
    let changed = 0
    for (const row of rows) {
      const result = update.run(nowMs, nowMs, nowMs, row.id)
      if (Number(result.changes) !== 1) continue
      decision.run(row.id, nowMs)
      changed += 1
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/**
 * 成帖前结束（失败/驳回/取消）：这一单挑中的候选按当前时间回 pooled（未过期）或 expired（已过期）；
 * 已成帖（used）或已不在 picked 的候选不动；不删记录。
 */
export function releasePickedCandidatesByPost(database: DatabaseSync, postId: string, nowMs: number): number {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id, valid_until from we_media_candidate where status = 'picked' and picked_post_id = ?`
    ).all(postId) as unknown as ReadonlyArray<{ id: string; valid_until: number | null }>
    const toPooled = database.prepare(
      `update we_media_candidate
          set status = 'pooled', picked_post_id = null, picked_by = null, picked_at = null, updated_at = ?
        where id = ? and status = 'picked'`
    )
    const toExpired = database.prepare(
      `update we_media_candidate
          set status = 'expired', expired_at = coalesce(expired_at, ?), status_at = ?, updated_at = ?,
              picked_post_id = null, picked_by = null, picked_at = null
        where id = ? and status = 'picked'`
    )
    const unassign = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'unassign', 'picked', 'pooled', 'unassign', 'system', 'run-ended', ?)`
    )
    const expire = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'expire', 'picked', 'expired', 'expired', 'system', 'run-ended-expired', ?)`
    )
    let changed = 0
    for (const row of rows) {
      if (row.valid_until !== null && row.valid_until <= nowMs) {
        const result = toExpired.run(nowMs, nowMs, nowMs, row.id)
        if (Number(result.changes) !== 1) continue
        expire.run(row.id, nowMs)
      } else {
        const result = toPooled.run(nowMs, row.id)
        if (Number(result.changes) !== 1) continue
        unassign.run(row.id, nowMs)
      }
      changed += 1
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 起单失败补偿：本次挑中的候选回 pooled（清 picked_post_id/decision unassign），凭据恢复未用。 */
export function rollbackPick(database: DatabaseSync, input: Readonly<{ pass?: string; candidateIds: readonly string[] }>, nowMs: number): number {
  database.exec('begin immediate')
  try {
    const update = database.prepare(
      `update we_media_candidate
          set status = 'pooled', picked_post_id = null, picked_by = null, picked_at = null, updated_at = ?
        where id = ? and status = 'picked' and picked_post_id is null`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'unassign', 'picked', 'pooled', 'unassign', 'system', 'start-failed', ?)`
    )
    let changed = 0
    for (const id of input.candidateIds) {
      const result = update.run(nowMs, id)
      if (Number(result.changes) !== 1) continue
      decision.run(id, nowMs)
      changed += 1
    }
    if (input.pass !== undefined) database.prepare(
      `update we_media_candidate_pick_pass set used_at = null where pass = ?`
    ).run(input.pass)
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}
