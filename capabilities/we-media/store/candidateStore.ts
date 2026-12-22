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
  CandidateExpireResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import { readCandidateBoard, readCandidateDetail } from './candidateRead'
import {
  claimNextPendingGate,
  failGateCandidate,
  gateStateOf,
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

/** 候选两池/详情/写口/初读作业共用的帖子库端口（与发帖三表同一连接、同一服务时钟）。 */
export type CandidateStorePort = Readonly<{
  /** 候选两池只读（S2，服务时钟派生 validityState；读口不含已过期）。 */
  candidateBoard: (input?: CandidateBoardInput) => CandidateBoardData
  /** 候选详情只读（任意状态；不存在 = null）。 */
  candidateDetail: (id: string) => CandidateDetail | null
  /** S3 入池唯一写口（pending_gate + submit 留痕；幂等）。 */
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  /** S3 初判决定（CAS pending_gate；shape 校验）。 */
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  /** S3 丢弃/作废（只允许未成单候选）。 */
  discardCandidate: (input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) => CandidateDiscardResult
  /** S3 判定未成重试（gate_failed → pending_gate）。 */
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string }>) => CandidateRetryResult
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
}>

export function createCandidateStorePort(database: DatabaseSync, now: () => number): CandidateStorePort {
  return {
    candidateBoard: (input = {}) => readCandidateBoard(database, input, now()),
    candidateDetail: (id) => readCandidateDetail(database, id, now()),
    submitCandidate: (input) => submitCandidate(database, input, now()),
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
    gateStateOf: (candidateId) => gateStateOf(database, candidateId)
  }
}
