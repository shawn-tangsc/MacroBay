/**
 * 候选素材 / 候选观点两池与详情读口契约（S2，技术方案 §三 3.2）。
 *
 * 八态固定枚举、can_write/validity_ 系列、provider_/source_ 系列、user_request 都是事实字段；
 * `validityState`（ok/soon/gone/not_stored）与 `writable` 不落库，由读口按服务时钟派生一次。
 */
export const CANDIDATE_POOLS = ['material', 'view'] as const
export type CandidatePool = (typeof CANDIDATE_POOLS)[number]

export const CANDIDATE_STATUSES = ['pending_gate', 'gate_failed', 'pooled', 'picked', 'used', 'expired', 'rejected', 'discarded'] as const
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number]

export const CANDIDATE_CONTENT_KINDS = ['text', 'image', 'link'] as const
export type CandidateContentKind = (typeof CANDIDATE_CONTENT_KINDS)[number]

export const CANDIDATE_PROVIDER_KINDS = ['module', 'agent', 'user'] as const
export type CandidateProviderKind = (typeof CANDIDATE_PROVIDER_KINDS)[number]

export const CANDIDATE_SOURCE_KINDS = ['news', 'analysis', 'published', 'external', 'user', 'unknown'] as const
export type CandidateSourceKind = (typeof CANDIDATE_SOURCE_KINDS)[number]

export const CANDIDATE_CAN_WRITE_VALUES = ['writable', 'unwritable'] as const
export type CandidateCanWrite = (typeof CANDIDATE_CAN_WRITE_VALUES)[number]

export const CANDIDATE_VALIDITY_KINDS = ['duration', 'until_next_release', 'none'] as const
export type CandidateValidityKind = (typeof CANDIDATE_VALIDITY_KINDS)[number]

export const CANDIDATE_VALIDITY_STATES = ['ok', 'soon', 'gone', 'not_stored'] as const
export type CandidateValidityState = (typeof CANDIDATE_VALIDITY_STATES)[number]

export const CANDIDATE_DECISION_KINDS = ['submit', 'gate', 'recheck', 'pick', 'used', 'unassign', 'discard', 'retry', 'expire'] as const
export type CandidateDecisionKind = (typeof CANDIDATE_DECISION_KINDS)[number]

export const CANDIDATE_DECIDED_BY_KINDS = ['agent', 'user', 'module', 'system'] as const
export type CandidateDecidedByKind = (typeof CANDIDATE_DECIDED_BY_KINDS)[number]

/** 六维原始档位（§9.61 v2；代码只做范围校验与总分算术，不设及格线）。 */
export type CandidateScoreDims = Readonly<{
  money: number
  figure: number
  drama: number
  timing: number
  evidence: number
  audience: number
}>

export type CandidateScoreOrigin = 'gate' | 'backfill' | 'recheck'

/** §9.17/§9.48 时效声明：released-actual＝已公布实际值（3h）；policy-earnings＝政策/监管+真正财报预告/指引/前瞻（7d）；standard＝其它（12h）。 */
export const CANDIDATE_TIMELINESS_KINDS = ['released-actual', 'policy-earnings', 'standard'] as const
export type CandidateTimelinessKind = (typeof CANDIDATE_TIMELINESS_KINDS)[number]

/** §9.16 当前时效档状态（读时折算；供详情/排查/测试，不要求上屏）。 */
export const CANDIDATE_TIMING_STATES = ['held', 'window-expired', 'off-board', 'unchecked', 'static', 'decayed'] as const
export type CandidateTimingState = (typeof CANDIDATE_TIMING_STATES)[number]

/** 读口实际给出的 fresh 总分与六维（score 只在 score_content_hash===content_hash 时出现）。 */
export type CandidateScore = Readonly<{
  total: number
  money: number
  figure: number
  drama: number
  timing: number
  evidence: number
  audience: number
  scoredAt: number
  origin: CandidateScoreOrigin
  /** §9.16 当前分的时效依据：初评时效档、生效时效窗口终点、当前时效状态。 */
  timingBase?: number
  timingUntil?: number | null
  timingState?: CandidateTimingState
}>

export type CandidateBoardRow = Readonly<{
  id: string
  pool: CandidatePool
  contentKind: CandidateContentKind
  text: string
  title?: string
  url?: string
  imageRef?: string
  imageState: 'none' | 'stored' | 'failed'
  imageError?: string
  sourceKind: CandidateSourceKind
  sourceRef?: string
  sourceLabel?: string
  /** 派生（不落库）：来源未记录 / 来源读不到 / 有来源；卡面与详情共用同一判断。 */
  sourceState: 'ok' | 'absent' | 'unavailable'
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
  /** 派生：可写入池且未过期；初读不写与已过期都不是 true。 */
  writable: boolean
  /** 派生：ok/soon/gone/not_stored；已过期行不会进池列表（详情可查）。 */
  validityState: CandidateValidityState
  pickedPostId?: string
  /** 同题/同事件结构化去重指针（§9.10；详情与记录可查）。 */
  duplicateOfCandidateId?: string
  supersedesCandidateId?: string
  supersededByCandidateId?: string
  eventKey?: string
  /** 总分（只有 fresh 评分才有；缺失=未评分，0 是有效分）。 */
  score?: number
  createdAt: number
  updatedAt: number
}>

export type CandidateBoardCounts = Readonly<{
  writable: number
  total: number
}>

export type CandidateBoardPool = Readonly<{
  items: readonly CandidateBoardRow[]
  counts: CandidateBoardCounts
}>

export type CandidateGateStripItem = Readonly<{
  id: string
  pool: CandidatePool
  providerKind: CandidateProviderKind
  providerLabel: string
  enteredAt: number
  status: 'pending_gate' | 'gate_failed'
  statusReason?: string
  gateLastError?: string
  gateAttempts: number
}>

export type CandidateDecision = Readonly<{
  id: number
  candidateId: string
  kind: CandidateDecisionKind
  fromStatus?: CandidateStatus
  toStatus?: CandidateStatus
  outcome?: string
  canWrite?: CandidateCanWrite
  validityKind?: CandidateValidityKind
  validityHours?: number
  validUntil?: number
  reason?: string
  decidedByKind?: CandidateDecidedByKind
  decidedBy?: string
  sessionId?: string
  relatedCandidateId?: string
  relation?: 'duplicate-of' | 'supersedes' | 'superseded-by'
  scoreTotal?: number
  scoreDims?: CandidateScoreDims
  /** §9.16 初评/补评给的时效窗口终点（毫秒）；未给为 undefined。 */
  scoreTimingUntil?: number
  /** §9.17 时效声明快照。 */
  timelinessKind?: CandidateTimelinessKind
  timelinessAnchorAt?: number
  decidedAt: number
}>

export type CandidateBoardData = Readonly<{
  pools: Readonly<{
    material: CandidateBoardPool
    view: CandidateBoardPool
  }>
  /** pending_gate / gate_failed（待初判条数据）；不含不收/已过时。 */
  gateStrip: readonly CandidateGateStripItem[]
  recentDecision: CandidateDecision | null
}>

export type CandidateBoardInput = Readonly<{ pool?: CandidatePool }>

/** §9.16 读口上下文：同一份当时热点榜喂给当前分折算（列表/详情/按钮/上下文共用）。 */
export type CandidateReadContext = Readonly<{
  hotBoard?: import('./candidateSourcePort').PostCandidateSourceHotTopicBoard
}>

export type CandidateBoardResult =
  | Readonly<{ state: 'available'; board: CandidateBoardData }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type CandidateSourcePost = Readonly<{
  postId: string
  title: string
  bodyText: string
  groupName?: string
}>

/** §9.14 起单时原样读出的当前 gate accept 结论（不重算、不推断；无则返回 undefined）。 */
export type CandidateGateConclusion = Readonly<{
  canWrite: 'writable'
  validityKind: CandidateValidityKind
  validityHours?: number
  validUntil?: number
  reason?: string
  scoreTotal?: number
  scoreDims?: CandidateScoreDims
  decidedAt?: number
}>

export type CandidateDetail = Omit<CandidateBoardRow, 'score'> & Readonly<{
  sourcePost?: CandidateSourcePost
  decisions: readonly CandidateDecision[]
  recentDecision: CandidateDecision | null
  /** 六维 + 总分（只认 fresh；未评/分数过期时不出现）。 */
  score?: CandidateScore
  scoreFresh: boolean
  /** §9.17 已声明时效类型、公布/事件时刻、一次性复评时刻（旧行无=standard/未复评）。 */
  timelinessKind?: CandidateTimelinessKind
  timelinessAnchorAt?: number
  timelinessReviewedAt?: number
}>

export type CandidateDetailResult =
  | Readonly<{ state: 'available'; candidate: CandidateDetail | null }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
