import type {
  CandidateCanWrite,
  CandidateContentKind,
  CandidatePool,
  CandidateProviderKind,
  CandidateSourceKind,
  CandidateStatus,
  CandidateValidityKind
} from './candidate'
import type { PostCandidateSourceHotTopicBoard } from './candidateSourcePort'

/** 入池唯一写口（S3）：入池只写 pending_gate + decision(submit)，不判内容/时效。 */
export type CandidateSubmitInput = Readonly<{
  pool: CandidatePool
  contentKind: CandidateContentKind
  text: string
  title?: string
  url?: string
  imageRef?: string
  imageState?: 'none' | 'stored' | 'failed'
  imageError?: string
  sourceKind?: CandidateSourceKind
  sourceRef?: string
  sourceLabel?: string
  sourcePublishedAt?: number
  userRequest?: string
  providerKind: CandidateProviderKind
  providerId: string
  providerLabel: string
  eventAt?: number
  idempotencyKey?: string
  /** 申猴事件键（只存作上下文线索，不作硬幂等/去重键；见 §9.10.4）。 */
  eventKey?: string
  /** 测试/嵌入可注入 id；生产不传，服务生成。 */
  id?: string
}>

export type CandidateSubmitResult =
  | Readonly<{
      ok: true
      candidate: Readonly<{ id: string; status: CandidateStatus }>
      idempotent: boolean
      /** 命中规范化 URL / 标题同键时的去重键类型（§9.10.4）。 */
      dedupeKind?: 'url' | 'title'
    }>
  | Readonly<{ ok: false; reason: 'invalid-shape'; detail: string }>

export type CandidateDecisionOutcome = 'accept' | 'reject' | 'failed'

export type CandidateDecideInput = Readonly<{
  candidateId: string
  sessionId: string
  outcome: CandidateDecisionOutcome
  canWrite?: CandidateCanWrite
  validityKind?: CandidateValidityKind
  validityHours?: number
  validUntil?: number
  reason?: string
  decidedBy?: string
  /** 同一事实重复：只许 outcome='reject'；指向原候选 id。 */
  duplicateOf?: string
  /** 同一事件新进展：只许 outcome='accept'；指向被替换的 pooled 候选 id。 */
  supersedesId?: string
  /** 初评六维评分（accept/reject 必填；failed 不评忽略）。 */
  score?: unknown
  /** §9.16 可选：时效与势能档位到什么时候为止还成立（毫秒）；缺省用 valid_until 兜底。 */
  timingUntil?: number
  /** §9.17 可选时效声明（accept/reject 有效；failed 忽略）：released-actual|standard，默认 standard。 */
  timelinessKind?: unknown
  /** §9.17 released-actual 时必填：公布/事件时刻（ISO 或毫秒）。 */
  timelinessAnchorAt?: unknown
  /** §9.20 准入判定用的当时热点榜（工具层传；不传＝榜不可核保持初评档）。 */
  hotBoard?: PostCandidateSourceHotTopicBoard
}>

export type CandidateDecideResult =
  | Readonly<{
      ok: true
      status: 'pooled' | 'rejected' | 'gate_failed' | 'discarded'
      idempotent?: boolean
      poolAdmission?: 'admitted' | 'evicted' | 'dropped'
      /** §9.48.3：本次是该候选第一次 gate 决定（此前无任何 kind='gate' 决定行）；仅 accept 可带。 */
      firstGateDecision?: boolean
    }>
  | Readonly<{
      ok: false
      reason: 'not-found' | 'conflict' | 'session-mismatch' | 'invalid-shape' | 'dedupe-target-invalid' | 'timeliness-expired'
      currentStatus?: CandidateStatus
      detail?: string
    }>

export type CandidateSupersedeResult =
  | Readonly<{ ok: true; oldId: string; canonicalId: string }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict' | 'invalid-shape' | 'dedupe-target-invalid'; detail?: string }>

export type CandidateDiscardResult =
  | Readonly<{ ok: true; status: 'discarded' }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict' | 'invalid-shape'; currentStatus?: CandidateStatus }>

/** §9.53 候选池用户手动删除固定原因（只由服务端落库，不接收 from IPC/UI）。 */
export const USER_CANDIDATE_DELETE_REASON = '用户手动删除'

/** §9.53 用户右键删除的固定结果码；ok 仅 discarded 为 true。 */
export type CandidatePoolDeleteCode = 'discarded' | 'using' | 'gone' | 'expired' | 'failed' | 'not-wired'
export type CandidatePoolDeleteResult = Readonly<{
  ok: boolean
  code: CandidatePoolDeleteCode
  detail?: string
}>

export type CandidateRetryResult =
  | Readonly<{ ok: true; status: 'pending_gate' }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict'; currentStatus?: CandidateStatus }>

export type CandidateExpireResult = Readonly<{ expired: number }>

/** 候选来源同步的窄写口（§13）：只补写未采用、未终态候选的展示字段；gate_failed 可补；rejected 仅 worthy 一次性再初读。 */
export type CandidateEnrichInput = Readonly<{
  /** 按候选幂等键与/或来源引用定位（至少给一个）。 */
  idempotencyKey?: string
  sourceRef?: string
  title?: string
  text?: string
  /** #85 旧热点候选补证同步更新来源链接（仅 http(s)；与 text 同事务、重算 content_hash）。 */
  url?: string
  sourceLabel?: string
  eventAt?: number
  /** §18.2 一次性例外：rejected 热点在 worthy+解读到达时同一条再初读一次（已用过则拒绝）。 */
  requeueRejected?: boolean
}>

export type CandidateEnrichResult =
  | Readonly<{ ok: true; id: string; updated: boolean; requeued?: boolean }>
  | Readonly<{
      ok: false
      reason: 'not-found' | 'not-enrichable' | 'invalid-shape'
      currentStatus?: CandidateStatus
      detail?: string
    }>
