import type { CandidateDetail, CandidateStatus } from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import { requestCandidateGate } from './candidateJobPorts'

/** 候选工具（S3）用到的唯一写口/读口；由 `wirePostBoard` 在打开帖子库后接线。 */
export type CandidateToolPort = Readonly<{
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string }>) => CandidateRetryResult
  candidateDetail: (id: string) => CandidateDetail | null
  /** 候选当前状态与初读会话（read/decide 只认本次会话的待初读候选）。 */
  gateStateOf: (candidateId: string) => Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined
}>

let currentPort: CandidateToolPort | undefined

export function setCandidateToolPort(port: CandidateToolPort | undefined): void {
  currentPort = port
}

export function currentCandidateToolPort(): CandidateToolPort | undefined {
  return currentPort
}

export function createCandidateToolPort(port: CandidateToolPort): CandidateToolPort {
  return Object.freeze({
    submitCandidate: (input) => {
      const result = port.submitCandidate(input)
      if (result.ok) requestCandidateGate()
      return result
    },
    decideCandidate: (input) => {
      const result = port.decideCandidate(input)
      if (result.ok) requestCandidateGate()
      return result
    },
    retryCandidate: (input) => {
      const result = port.retryCandidate(input)
      if (result.ok) requestCandidateGate()
      return result
    },
    candidateDetail: (id) => port.candidateDetail(id),
    gateStateOf: (candidateId) => port.gateStateOf(candidateId)
  })
}
