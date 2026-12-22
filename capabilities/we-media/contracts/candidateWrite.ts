import type {
  CandidateCanWrite,
  CandidateContentKind,
  CandidatePool,
  CandidateProviderKind,
  CandidateSourceKind,
  CandidateStatus,
  CandidateValidityKind
} from './candidate'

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
  /** 测试/嵌入可注入 id；生产不传，服务生成。 */
  id?: string
}>

export type CandidateSubmitResult =
  | Readonly<{ ok: true; candidate: Readonly<{ id: string; status: 'pending_gate' }>; idempotent: boolean }>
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
}>

export type CandidateDecideResult =
  | Readonly<{ ok: true; status: 'pooled' | 'rejected' | 'gate_failed' }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict' | 'session-mismatch' | 'invalid-shape'; currentStatus?: CandidateStatus; detail?: string }>

export type CandidateDiscardResult =
  | Readonly<{ ok: true; status: 'discarded' }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict' | 'invalid-shape'; currentStatus?: CandidateStatus }>

export type CandidateRetryResult =
  | Readonly<{ ok: true; status: 'pending_gate' }>
  | Readonly<{ ok: false; reason: 'not-found' | 'conflict'; currentStatus?: CandidateStatus }>

export type CandidateExpireResult = Readonly<{ expired: number }>
