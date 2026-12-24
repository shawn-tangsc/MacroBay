import type { DatabaseSync } from 'node:sqlite'

import type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateDetail,
  CandidateStatus
} from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateDiscardResult,
  CandidateEnrichInput,
  CandidateEnrichResult,
  CandidateExpireResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import { readCandidateBoard, readCandidateDetail } from './candidateRead'
import { readCandidateContext } from './candidateContext'
import type { CandidateContextInput, CandidateContextResult } from '../contracts/candidateContext'
import {
  claimNextPendingGate,
  failGateCandidate,
  gateStateOf,
  hasPendingGate,
  inFlightGateId,
  sweepTimedOutGates
} from './candidateGate'
import {
  decideCandidate,
  discardCandidate,
  expireCandidates,
  retryCandidate,
  submitCandidate
} from './candidateWrite'
import { enrichCandidate } from './candidateEnrich'
import {
  activePickPass,
  attachPickedPost,
  invalidatePickPass,
  issueOrReusePickPass,
  listPickableCandidates,
  markCandidatesUsedByPost,
  pickCandidates,
  pickableCounts,
  pickableMainCounts,
  releasePickedCandidatesByPost,
  rollbackPick,
  type CandidatePickIssue,
  type CandidatePickMoveInput,
  type CandidatePickMoveResult,
  type CandidatePickableResult
} from './candidatePick'
import { pickCandidateDirect, type CandidateDirectPickResult } from './candidateDirectPick'
import { openPostRow, setPostStateRow } from './publishBoardOpenedPost'

/** 候选两池/详情/写口/初读作业共用的帖子库端口（与发帖三表同一连接、同一服务时钟）。 */
export type CandidateStorePort = Readonly<{
  /** 候选两池只读（S2，服务时钟派生 validityState；读口不含已过期）。 */
  candidateBoard: (input?: CandidateBoardInput) => CandidateBoardData
  /** 候选详情只读（任意状态；不存在 = null）。 */
  candidateDetail: (id: string) => CandidateDetail | null
  /** 初评/挑选只读同题上下文（池/在编/已发分页，§9.10.1）。 */
  candidateContext: (input: CandidateContextInput) => CandidateContextResult
  /** S3 入池唯一写口（pending_gate + submit 留痕；幂等）。 */
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  /** §13 来源同步窄写口：仅 pending_gate/pooled 补写展示字段；不改状态/decision/占用。 */
  enrichCandidate: (input: CandidateEnrichInput) => CandidateEnrichResult
  /** S3 初判决定（CAS pending_gate；shape 校验）。 */
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  /** S3 丢弃/作废（只允许未成单候选）。 */
  discardCandidate: (input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) => CandidateDiscardResult
  /** S3 判定未成重试（gate_failed → pending_gate）。 */
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string; decidedByKind?: 'agent' | 'module' | 'user' | 'system' }>) => CandidateRetryResult
  /** S3 到期移出（pooled 且 valid_until <= now → expired + decision expire）。 */
  expireCandidates: () => CandidateExpireResult
  /** S3 初读占用：当前被占用（gate_session_id 非空）的待初读候选 id。 */
  inFlightGateId: () => string | undefined
  /** S3 初读 FIFO 占用最老一条待初读（CAS + gate_session_id）；没有返回 null。 */
  claimNextPendingGate: (sessionId: string) => Readonly<{ candidate: CandidateDetail; attempts: number }> | null
  /** S3 初读运行失败（图片读不到/叫醒失败/超时）→ gate_failed + decision(gate, failed)。 */
  failGateCandidate: (input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>) => boolean
  /** S3 初读占用超时清扫（gate_claimed_at 超过 timeoutMs → gate_failed(timeout)）。 */
  sweepTimedOutGates: (timeoutMs: number) => number
  /** 候选当前状态与初读会话（read/decide 校验 gateSessionId）。 */
  gateStateOf: (candidateId: string) => Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined
  /** 有没有未占用的 pending_gate（expiry 作业自愈积压用）。 */
  hasPendingGate: () => boolean
  /** S4 挑选：复用或生成一次性 pickPass（30 分钟、未用可复用）。 */
  issuePickPass: (trigger: string) => CandidatePickIssue
  /** S4 挑选：池里可挑条数（给叫醒消息用）。 */
  pickableCounts: () => Readonly<{ material: number; view: number }>
  /** 可作主内容的可挑数（pooled+writable+未过期且有正文或链接）。 */
  pickableMainCounts: () => Readonly<{ material: number; view: number }>
  /** 当前未用未过期 pickPass（含 trigger）；没有 undefined。 */
  activePickPass: () => Readonly<{ pass: string; trigger: string; createdAt: number; expiresAt: number }> | undefined
  /** 作废一条未用 pass（叫醒失败释放 user-button 在途凭据）。 */
  invalidatePickPass: (pass: string) => boolean
  /** S4 挑选：凭 pass 列出两池可挑候选（pooled + writable + 未过期）。 */
  pickableCandidates: (pickPass: string) => CandidatePickableResult
  /** S4 挑选：校验 + 消耗 pass + 逐条 CAS pooled→picked（同一事务）。 */
  pickCandidates: (input: CandidatePickMoveInput) => CandidatePickMoveResult
  /** §9.12 候选卡右键用户点名直起单：不读不写 pickPass，CAS pooled+writable+未过期→picked。 */
  pickCandidateDirect: (input: Readonly<{ candidateId: string }>) => CandidateDirectPickResult
  /** 起单成功后关联候选到 picked_post_id（开单行由调用方另开）。 */
  attachPickedPost: (input: Readonly<{ postId: string; candidateIds: readonly string[] }>) => number
  /** 候选来源订单开单行：originKind='candidate'、originRef=主素材候选 id。 */
  openPostForCandidate: (input: Readonly<{ id: string; originRef: string }>) => 'opened' | 'existing'
  /** 成帖：picked_post_id 指向这一单的候选 → used + decision used。 */
  markCandidatesUsedByPost: (postId: string) => number
  /** 成帖前结束：未过期回 pooled、已过期 expired；used/非 picked 不动。 */
  releasePickedCandidatesByPost: (postId: string) => number
  /** 起单失败补偿：候选回 pooled、pass 恢复未用。 */
  rollbackPick: (input: Readonly<{ pass?: string; candidateIds: readonly string[] }>) => number
  /** 成帖前结束/重启孤儿：把在编订单行移出 drafting（published 行不会被倒退）。 */
  closePostWithoutPublish: (input: Readonly<{ postId: string; state: 'discarded' }>) => 'updated' | 'absent'
}>

export function createCandidateStorePort(database: DatabaseSync, now: () => number): CandidateStorePort {
  return {
    candidateBoard: (input = {}) => readCandidateBoard(database, input, now()),
    candidateDetail: (id) => readCandidateDetail(database, id, now()),
    candidateContext: (input) => readCandidateContext(database, input, now()),
    submitCandidate: (input) => submitCandidate(database, input, now()),
    enrichCandidate: (input) => enrichCandidate(database, input, now()),
    decideCandidate: (input) => decideCandidate(database, input, now()),
    discardCandidate: (input) => discardCandidate(database, input, now()),
    retryCandidate: (input) => retryCandidate(database, input, now()),
    expireCandidates: () => expireCandidates(database, now()),
    inFlightGateId: () => inFlightGateId(database),
    claimNextPendingGate: (sessionId) => {
      const claimed = claimNextPendingGate(database, sessionId, now())
      if (claimed === null) return null
      const candidate = readCandidateDetail(database, claimed.id, now())
      return candidate === null ? null : { candidate, attempts: claimed.attempts }
    },
    failGateCandidate: (input) => failGateCandidate(database, input, now()),
    sweepTimedOutGates: (timeoutMs) => sweepTimedOutGates(database, timeoutMs, now()),
    gateStateOf: (candidateId) => gateStateOf(database, candidateId),
    hasPendingGate: () => hasPendingGate(database),
    issuePickPass: (trigger) => issueOrReusePickPass(database, { trigger }, now()),
    pickableCounts: () => pickableCounts(database, now()),
    pickableMainCounts: () => pickableMainCounts(database, now()),
    activePickPass: () => activePickPass(database, now()),
    invalidatePickPass: (pass) => invalidatePickPass(database, pass, now()),
    pickableCandidates: (pickPass) => listPickableCandidates(database, pickPass, now()),
    pickCandidates: (input) => pickCandidates(database, input, now()),
    pickCandidateDirect: (input) => pickCandidateDirect(database, input, now()),
    attachPickedPost: (input) => attachPickedPost(database, input.postId, input.candidateIds, now()),
    openPostForCandidate: (input) => openPostRow(database, { id: input.id, at: now(), originRef: input.originRef, originKind: 'candidate' }),
    markCandidatesUsedByPost: (postId) => markCandidatesUsedByPost(database, postId, now()),
    releasePickedCandidatesByPost: (postId) => releasePickedCandidatesByPost(database, postId, now()),
    rollbackPick: (input) => rollbackPick(database, input, now()),
    closePostWithoutPublish: (input) => setPostStateRow(database, input.postId, input.state, now())
  }
}
