import type { CandidateDetail } from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'

/** 候选工具（S3）用到的唯一写口/读口；由 `wirePostBoard` 在打开帖子库后接线。 */
export type CandidateToolPort = Readonly<{
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string }>) => CandidateRetryResult
  candidateDetail: (id: string) => CandidateDetail | null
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
    submitCandidate: (input) => port.submitCandidate(input),
    decideCandidate: (input) => port.decideCandidate(input),
    retryCandidate: (input) => port.retryCandidate(input),
    candidateDetail: (id) => port.candidateDetail(id)
  })
}
