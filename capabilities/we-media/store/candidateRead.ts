import type { DatabaseSync } from 'node:sqlite'

import type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateBoardPool,
  CandidateBoardRow,
  CandidateCanWrite,
  CandidateContentKind,
  CandidateDecidedByKind,
  CandidateDecision,
  CandidateDecisionKind,
  CandidateDetail,
  CandidateGateStripItem,
  CandidatePool,
  CandidateProviderKind,
  CandidateReadContext,
  CandidateScore,
  CandidateScoreOrigin,
  CandidateSourceKind,
  CandidateStatus,
  CandidateValidityKind,
  CandidateValidityState
} from '../contracts/candidate'
import { currentScoreOf, isScoreFresh, parseStoredScoreDims, type CurrentScore } from './candidateScore'
import { compareBoardCandidates } from './candidateOrder'
import { candidateVisibleSql } from './candidateVisible'

const DEFAULT_POOL: CandidatePool = 'material'

function textOf(value: unknown): string | undefined {
  return value === null || value === undefined || value === '' ? undefined : String(value)
}

function numberOf(value: unknown): number | undefined {
  return value === null || value === undefined ? undefined : Number(value)
}

function rowOf(raw: Record<string, unknown>): {
  id: string
  pool: CandidatePool
  contentKind: CandidateContentKind
  text: string
  url?: string
  title?: string
  imageRef?: string
  imageState: 'none' | 'stored' | 'failed'
  imageError?: string
  sourceKind: CandidateSourceKind
  sourceRef?: string
  sourceLabel?: string
  sourcePublishedAt?: number
  userRequest?: string
  providerKind: CandidateProviderKind
  providerId: string
  providerLabel: string
  eventAt?: number
  enteredAt: number
  status: CandidateStatus
  statusReason?: string
  canWrite: CandidateCanWrite
  validityKind: CandidateValidityKind
  validityHours?: number
  validUntil?: number
  validityReason?: string
  judgedAt?: number
  expiredAt?: number
  pickedPostId?: string
  duplicateOfCandidateId?: string
  supersedesCandidateId?: string
  supersededByCandidateId?: string
  eventKey?: string
  createdAt: number
  updatedAt: number
  gateLastError?: string
  gateAttempts: number
} {
  return {
    id: String(raw.id),
    pool: String(raw.pool) as CandidatePool,
    contentKind: String(raw.content_kind) as CandidateContentKind,
    text: String(raw.text ?? ''),
    ...(textOf(raw.url) === undefined ? {} : { url: textOf(raw.url)! }),
    ...(textOf(raw.title) === undefined ? {} : { title: textOf(raw.title)! }),
    ...(textOf(raw.image_ref) === undefined ? {} : { imageRef: textOf(raw.image_ref)! }),
    imageState: String(raw.image_state ?? 'none') as 'none' | 'stored' | 'failed',
    ...(textOf(raw.image_error) === undefined ? {} : { imageError: textOf(raw.image_error)! }),
    sourceKind: String(raw.source_kind) as CandidateSourceKind,
    ...(textOf(raw.source_ref) === undefined ? {} : { sourceRef: textOf(raw.source_ref)! }),
    ...(textOf(raw.source_label) === undefined ? {} : { sourceLabel: textOf(raw.source_label)! }),
    ...(numberOf(raw.source_published_at) === undefined ? {} : { sourcePublishedAt: numberOf(raw.source_published_at)! }),
    ...(textOf(raw.user_request) === undefined ? {} : { userRequest: textOf(raw.user_request)! }),
    providerKind: String(raw.provider_kind) as CandidateProviderKind,
    providerId: String(raw.provider_id),
    providerLabel: String(raw.provider_label),
    ...(numberOf(raw.event_at) === undefined ? {} : { eventAt: numberOf(raw.event_at)! }),
    enteredAt: Number(raw.entered_at),
    status: String(raw.status) as CandidateStatus,
    ...(textOf(raw.status_reason) === undefined ? {} : { statusReason: textOf(raw.status_reason)! }),
    canWrite: String(raw.can_write) as CandidateCanWrite,
    validityKind: String(raw.validity_kind) as CandidateValidityKind,
    ...(numberOf(raw.validity_hours) === undefined ? {} : { validityHours: numberOf(raw.validity_hours)! }),
    ...(numberOf(raw.valid_until) === undefined ? {} : { validUntil: numberOf(raw.valid_until)! }),
    ...(textOf(raw.validity_reason) === undefined ? {} : { validityReason: textOf(raw.validity_reason)! }),
    ...(numberOf(raw.judged_at) === undefined ? {} : { judgedAt: numberOf(raw.judged_at)! }),
    ...(numberOf(raw.expired_at) === undefined ? {} : { expiredAt: numberOf(raw.expired_at)! }),
    ...(textOf(raw.picked_post_id) === undefined ? {} : { pickedPostId: textOf(raw.picked_post_id)! }),
    ...(textOf(raw.duplicate_of_candidate_id) === undefined ? {} : { duplicateOfCandidateId: textOf(raw.duplicate_of_candidate_id)! }),
    ...(textOf(raw.supersedes_candidate_id) === undefined ? {} : { supersedesCandidateId: textOf(raw.supersedes_candidate_id)! }),
    ...(textOf(raw.superseded_by_candidate_id) === undefined ? {} : { supersededByCandidateId: textOf(raw.superseded_by_candidate_id)! }),
    ...(textOf(raw.event_key) === undefined ? {} : { eventKey: textOf(raw.event_key)! }),
    createdAt: Number(raw.created_at),
    updatedAt: Number(raw.updated_at),
    ...(textOf(raw.gate_last_error) === undefined ? {} : { gateLastError: textOf(raw.gate_last_error)! }),
    gateAttempts: Number(raw.gate_attempts ?? 0)
  }
}

/**
 * 当前有效状态派生（一处实现，不落库）：
 * 不可写 → not_stored；到期 → gone；剩余 ≤ 该段有效期 1/4 → soon；否则 ok。
 * duration 用 validity_hours；until_next_release 用 valid_until - judged_at；none 恒 ok。
 */
export function validityStateOf(
  input: Readonly<{
    canWrite: CandidateCanWrite
    validityKind: CandidateValidityKind
    validityHours?: number
    validUntil?: number
    judgedAt?: number
  }>,
  nowMs: number
): CandidateValidityState {
  if (input.canWrite === 'unwritable') return 'not_stored'
  if (input.validUntil === undefined) return 'ok'
  if (nowMs >= input.validUntil) return 'gone'
  if (input.validityKind === 'none') return 'ok'
  let segmentMs: number | undefined
  if (input.validityKind === 'duration' && input.validityHours !== undefined && input.validityHours > 0) {
    segmentMs = input.validityHours * 3_600_000
  } else if (input.validityKind === 'until_next_release' && input.judgedAt !== undefined && input.validUntil > input.judgedAt) {
    segmentMs = input.validUntil - input.judgedAt
  }
  if (segmentMs !== undefined && input.validUntil - nowMs <= segmentMs / 4) return 'soon'
  return 'ok'
}

function boardRowOf(
  raw: Record<string, unknown>,
  nowMs: number,
  sourceState: CandidateBoardRow['sourceState'],
  current: CurrentScore | undefined
): CandidateBoardRow {
  const row = rowOf(raw)
  const validityState = row.status === 'expired' ? 'gone' : validityStateOf(row, nowMs)
  return Object.freeze({
    id: row.id,
    pool: row.pool,
    contentKind: row.contentKind,
    text: row.text,
    ...(row.title === undefined ? {} : { title: row.title }),
    ...(row.url === undefined ? {} : { url: row.url }),
    ...(row.imageRef === undefined ? {} : { imageRef: row.imageRef }),
    imageState: row.imageState,
    ...(row.imageError === undefined ? {} : { imageError: row.imageError }),
    sourceKind: row.sourceKind,
    ...(row.sourceRef === undefined ? {} : { sourceRef: row.sourceRef }),
    ...(row.sourceLabel === undefined ? {} : { sourceLabel: row.sourceLabel }),
    sourceState,
    ...(row.sourcePublishedAt === undefined ? {} : { sourcePublishedAt: row.sourcePublishedAt }),
    ...(row.userRequest === undefined ? {} : { userRequest: row.userRequest }),
    providerKind: row.providerKind,
    providerId: row.providerId,
    providerLabel: row.providerLabel,
    ...(row.eventAt === undefined ? {} : { eventAt: row.eventAt }),
    enteredAt: row.enteredAt,
    status: row.status,
    ...(row.statusReason === undefined ? {} : { statusReason: row.statusReason }),
    canWrite: row.canWrite,
    validityKind: row.validityKind,
    ...(row.validityHours === undefined ? {} : { validityHours: row.validityHours }),
    ...(row.validUntil === undefined ? {} : { validUntil: row.validUntil }),
    ...(row.validityReason === undefined ? {} : { validityReason: row.validityReason }),
    ...(row.judgedAt === undefined ? {} : { judgedAt: row.judgedAt }),
    ...(row.expiredAt === undefined ? {} : { expiredAt: row.expiredAt }),
    writable: row.canWrite === 'writable' && (validityState === 'ok' || validityState === 'soon'),
    validityState,
    ...(row.pickedPostId === undefined ? {} : { pickedPostId: row.pickedPostId }),
    ...(row.duplicateOfCandidateId === undefined ? {} : { duplicateOfCandidateId: row.duplicateOfCandidateId }),
    ...(row.supersedesCandidateId === undefined ? {} : { supersedesCandidateId: row.supersedesCandidateId }),
    ...(row.supersededByCandidateId === undefined ? {} : { supersededByCandidateId: row.supersededByCandidateId }),
    ...(row.eventKey === undefined ? {} : { eventKey: row.eventKey }),
    ...(current === undefined ? {} : { score: current.total }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  })
}

function decisionOf(raw: Record<string, unknown>): CandidateDecision {
  return Object.freeze({
    id: Number(raw.id),
    candidateId: String(raw.candidate_id),
    kind: String(raw.kind) as CandidateDecisionKind,
    ...(textOf(raw.from_status) === undefined ? {} : { fromStatus: String(raw.from_status) as CandidateStatus }),
    ...(textOf(raw.to_status) === undefined ? {} : { toStatus: String(raw.to_status) as CandidateStatus }),
    ...(textOf(raw.outcome) === undefined ? {} : { outcome: String(raw.outcome) }),
    ...(textOf(raw.can_write) === undefined ? {} : { canWrite: String(raw.can_write) as CandidateCanWrite }),
    ...(textOf(raw.validity_kind) === undefined ? {} : { validityKind: String(raw.validity_kind) as CandidateValidityKind }),
    ...(numberOf(raw.validity_hours) === undefined ? {} : { validityHours: numberOf(raw.validity_hours)! }),
    ...(numberOf(raw.valid_until) === undefined ? {} : { validUntil: numberOf(raw.valid_until)! }),
    ...(textOf(raw.reason) === undefined ? {} : { reason: String(raw.reason) }),
    ...(textOf(raw.decided_by_kind) === undefined ? {} : { decidedByKind: String(raw.decided_by_kind) as CandidateDecidedByKind }),
    ...(textOf(raw.decided_by) === undefined ? {} : { decidedBy: String(raw.decided_by) }),
    ...(textOf(raw.session_id) === undefined ? {} : { sessionId: String(raw.session_id) }),
    ...(textOf(raw.related_candidate_id) === undefined ? {} : { relatedCandidateId: String(raw.related_candidate_id) }),
    ...(raw.relation === 'duplicate-of' || raw.relation === 'supersedes' || raw.relation === 'superseded-by'
      ? { relation: raw.relation }
      : {}),
    ...(numberOf(raw.score_total) === undefined ? {} : { scoreTotal: numberOf(raw.score_total)! }),
    ...((() => {
      const dims = parseStoredScoreDims(raw.score_dims_json)
      return dims === undefined ? {} : { scoreDims: dims }
    })()),
    ...(numberOf(raw.score_timing_until) === undefined ? {} : { scoreTimingUntil: numberOf(raw.score_timing_until)! }),
    ...(raw.timeliness_kind === 'released-actual' || raw.timeliness_kind === 'policy-earnings' || raw.timeliness_kind === 'standard'
      ? { timelinessKind: raw.timeliness_kind as 'released-actual' | 'policy-earnings' | 'standard' }
      : {}),
    ...(numberOf(raw.timeliness_anchor_at) === undefined ? {} : { timelinessAnchorAt: numberOf(raw.timeliness_anchor_at)! }),
    decidedAt: Number(raw.decided_at)
  })
}

function recentDecisionOf(database: DatabaseSync): CandidateDecision | null {
  const raw = database.prepare(
    'select * from we_media_candidate_decision order by decided_at desc, id desc limit 1'
  ).get() as Record<string, unknown> | undefined
  return raw === undefined ? null : decisionOf(raw)
}

function gateStripOf(database: DatabaseSync, pool?: CandidatePool): readonly CandidateGateStripItem[] {
  const rows = (pool === undefined
    ? database.prepare(`select * from we_media_candidate where status in ('pending_gate','gate_failed') order by entered_at asc, id asc`).all()
    : database.prepare(`select * from we_media_candidate where status in ('pending_gate','gate_failed') and pool = ? order by entered_at asc, id asc`).all(pool)) as ReadonlyArray<Record<string, unknown>>
  return rows.map((raw) => {
    const row = rowOf(raw)
    return Object.freeze({
      id: row.id,
      pool: row.pool,
      providerKind: row.providerKind,
      providerLabel: row.providerLabel,
      enteredAt: row.enteredAt,
      status: row.status as 'pending_gate' | 'gate_failed',
      ...(row.statusReason === undefined ? {} : { statusReason: row.statusReason }),
      ...(row.gateLastError === undefined ? {} : { gateLastError: row.gateLastError }),
      gateAttempts: row.gateAttempts
    })
  })
}

function poolOf(rows: readonly CandidateBoardRow[], pool: CandidatePool): CandidateBoardPool {
  const items = rows.filter((row) => row.pool === pool)
  return Object.freeze({
    items: Object.freeze(items),
    counts: Object.freeze({
      writable: items.filter((row) => row.writable || row.status === 'picked').length,
      total: items.length
    })
  })
}

/**
 * 池面板读：
 * - 只返回已入库可写未过期（status='pooled'、can_write='writable'、未过期）；入池＝入库；
 * - 初读不写（rejected/unwritable）与其它不入库状态不进候选池列表（记录/判定仍可按 id 查详情）；
 * - 已过期（valid_until <= now）不进池；其它状态不进池；
 * - §A82：两池各自按新鲜总分倒序（未评分排有分之后、组内入池时间新→旧）；排序比较器与按钮共用
 *   `candidateOrder.ts`；counts.writable / total 只算池内可见项。
 * 服务时钟由调用方传入（store.now）。
 */
export function readCandidateBoard(
  database: DatabaseSync,
  input: CandidateBoardInput,
  nowMs: number,
  context?: CandidateReadContext
): CandidateBoardData {
  const pool = input.pool
  const visible = candidateVisibleSql('we_media_candidate')
  const rows = (pool === undefined
    ? database.prepare(`select * from we_media_candidate where ${visible}`).all(nowMs)
    : database.prepare(`select * from we_media_candidate where pool = ? and ${visible}`).all(pool, nowMs)) as ReadonlyArray<Record<string, unknown>>
  // 两池各自按当前总分倒序（§9.16：先按当时热点榜折算当前时效档，再喂同一比较器）；
  // 未评分在有分之后、组内新→旧；先全局排序再按池过滤，池内相对顺序不变。
  const prepared = rows.map((raw) => {
    const current = currentScoreOf(raw, nowMs, context?.hotBoard)
    return {
      raw,
      current,
      order: current === undefined
        ? { ...raw, score_total: null }
        : { ...raw, score_total: current.total, score_timing: current.dims.timing }
    }
  })
  const mapped = [...prepared].sort((a, b) => compareBoardCandidates(a.order, b.order, nowMs)).map(({ raw, current }) => {
    const row = rowOf(raw)
    const source = sourceOf(database, row)
    return boardRowOf(raw, nowMs, source.sourceState, current)
  })
  return Object.freeze({
    pools: Object.freeze({ material: poolOf(mapped, DEFAULT_POOL), view: poolOf(mapped, 'view') }),
    gateStrip: Object.freeze(gateStripOf(database, pool)),
    recentDecision: recentDecisionOf(database)
  })
}

function sourceOf(
  database: DatabaseSync,
  row: ReturnType<typeof rowOf>
): Readonly<{ sourceState: 'ok' | 'absent' | 'unavailable'; sourcePost?: CandidateDetail['sourcePost'] }> {
  if (row.sourceKind === 'published') {
    const post = row.sourceRef === undefined
      ? undefined
      : database.prepare(
        `select p.id, p.group_name, v.title, v.body_text
           from publish_post p
           left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
          where p.id = ?`
      ).get(row.sourceRef) as Record<string, unknown> | undefined
    if (post !== undefined) {
      const groupName = textOf(post.group_name)
      const sourcePost = Object.freeze({
        postId: String(post.id),
        title: String(post.title ?? ''),
        bodyText: String(post.body_text ?? ''),
        ...(groupName === undefined ? {} : { groupName })
      })
      return { sourceState: 'ok', sourcePost }
    }
    if (row.sourceLabel !== undefined) return { sourceState: 'ok' }
    return row.sourceRef === undefined ? { sourceState: 'absent' } : { sourceState: 'unavailable' }
  }
  if (row.sourceLabel !== undefined) return { sourceState: 'ok' }
  return row.sourceRef === undefined ? { sourceState: 'absent' } : { sourceState: 'unavailable' }
}

/** 候选详情读：任意状态可查；不存在返回 null（读失败由 IPC 层变成 unavailable）。 */
export function readCandidateDetail(
  database: DatabaseSync,
  id: string,
  nowMs: number,
  context?: CandidateReadContext
): CandidateDetail | null {
  const raw = database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown> | undefined
  if (raw === undefined) return null
  const row = rowOf(raw)
  const rule = sourceOf(database, row)
  const current = currentScoreOf(raw, nowMs, context?.hotBoard)
  const { score: _boardScore, ...base } = boardRowOf(raw, nowMs, rule.sourceState, current)
  const decisions = (database.prepare(
    'select * from we_media_candidate_decision where candidate_id = ? order by decided_at asc, id asc'
  ).all(id) as ReadonlyArray<Record<string, unknown>>).map(decisionOf)
  const scoreFresh = isScoreFresh(raw)
  const score: CandidateScore | undefined = scoreFresh && current !== undefined
    ? Object.freeze({
        total: current.total,
        audience: current.dims.audience,
        hook: current.dims.hook,
        wallet: current.dims.wallet,
        timing: current.dims.timing,
        source: current.dims.source,
        writable: current.dims.writable,
        scoredAt: Number(raw.scored_at ?? 0),
        origin: (raw.score_origin === 'backfill'
          ? 'backfill'
          : raw.score_origin === 'recheck'
            ? 'recheck'
            : 'gate') as CandidateScoreOrigin,
        timingBase: current.timingBase,
        timingUntil: current.timingUntil,
        timingState: current.timingState
      })
    : undefined
  return Object.freeze({
    ...base,
    ...rule,
    decisions: Object.freeze(decisions),
    recentDecision: decisions.length === 0 ? null : decisions[decisions.length - 1]!,
    scoreFresh,
    ...(score === undefined ? {} : { score }),
    ...(raw.timeliness_kind === 'released-actual' || raw.timeliness_kind === 'policy-earnings' || raw.timeliness_kind === 'standard'
      ? { timelinessKind: raw.timeliness_kind as 'released-actual' | 'policy-earnings' | 'standard' }
      : {}),
    ...(numberOf(raw.timeliness_anchor_at) === undefined ? {} : { timelinessAnchorAt: numberOf(raw.timeliness_anchor_at)! }),
    ...(numberOf(raw.timeliness_reviewed_at) === undefined ? {} : { timelinessReviewedAt: numberOf(raw.timeliness_reviewed_at)! })
  })
}
