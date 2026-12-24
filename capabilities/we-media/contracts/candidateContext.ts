import type { CandidatePool, CandidateStatus, CandidateValidityState } from './candidate'
import type { PostCandidateSourceHotTopicBoard } from './candidateSourcePort'

/** 初评/挑选只读同题上下文（§9.10.1）。 */
export const CANDIDATE_CONTEXT_SECTIONS = ['pool', 'active', 'published'] as const
export type CandidateContextSection = (typeof CANDIDATE_CONTEXT_SECTIONS)[number]

export type CandidateContextInput = Readonly<{
  gateSessionId?: string
  candidateId?: string
  pickPass?: string
  section?: CandidateContextSection
  cursor?: string
  limit?: number
}>

export type CandidateContextSelf = Readonly<{
  id: string
  pool: CandidatePool
  title?: string
  url?: string
  sourceLabel?: string
  providerLabel: string
  enteredAt: number
}>

export type CandidateContextPoolItem = Readonly<{
  id: string
  pool: CandidatePool
  title?: string
  textPreview: string
  url?: string
  sourceLabel?: string
  sourceRef?: string
  providerLabel: string
  status: 'pooled'
  validityState: CandidateValidityState
  enteredAt: number
  eventKey?: string
  /** fresh 总分（缺失=未评分；0 是有效分）。 */
  score?: number
}>

export type CandidateContextActiveItem = Readonly<{
  postId: string
  title: string
  state: 'writing' | 'review' | 'ready'
  boardState: 'drafting' | 'reviewable'
  originKind?: string
  originRef?: string
  updatedAt: number
  textPreview: string
}>

export type CandidateContextPublishedItem = Readonly<{
  postId: string
  title: string
  originKind?: string
  originRef?: string
  updatedAt: number
  textPreview: string
}>

export type CandidateContextPage<Item> = Readonly<{
  items: readonly Item[]
  total: number
  nextCursor?: string
}>

export type CandidateContextSections = Readonly<{
  pool?: CandidateContextPage<CandidateContextPoolItem>
  active?: CandidateContextPage<CandidateContextActiveItem>
  published?: CandidateContextPage<CandidateContextPublishedItem>
}>

export type CandidateContextResult =
  | Readonly<{
      ok: true
      mode: 'gate' | 'pick'
      self?: CandidateContextSelf
      sections: CandidateContextSections
      /** §9.11 当前热点榜（handler 顶层附加；不放进分页 sections、不经候选池过滤）。 */
      hotTopics?: PostCandidateSourceHotTopicBoard
    }>
  | Readonly<{
      ok: false
      reason: 'invalid-shape' | 'not-found' | 'conflict' | 'session-mismatch' | 'pass-missing' | 'pass-used' | 'pass-expired'
      currentStatus?: CandidateStatus
      detail?: string
    }>

export const CANDIDATE_CONTEXT_PREVIEW_CHARS = 160
export const CANDIDATE_CONTEXT_DEFAULT_LIMIT = 50
export const CANDIDATE_CONTEXT_MAX_LIMIT = 100
