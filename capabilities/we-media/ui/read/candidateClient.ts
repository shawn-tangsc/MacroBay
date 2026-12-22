import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateBoardResult,
  CandidateDetail,
  CandidateDetailResult
} from '../../contracts/candidate'
import { CANDIDATE_IPC_METHODS } from '../../contracts/candidateIpcMethods'

/**
 * 候选池读口渲染层客户端（S2）：board / detail 都返回带状态的联合。
 * 读不到不伪装成空池/没有这条；空池只是 available 且 items 为空。
 */
export function createCandidateClient(): Readonly<{
  board: (input?: CandidateBoardInput) => Promise<CandidateBoardResult>
  detail: (id: string) => Promise<CandidateDetailResult>
}> {
  return Object.freeze({
    async board(input?: CandidateBoardInput): Promise<CandidateBoardResult> {
      let raw: unknown
      try {
        raw = await invokeRegisteredMethod(CANDIDATE_IPC_METHODS.candidateBoard, input ?? {})
      } catch {
        return { state: 'unavailable', reasonCode: 'candidate-board-unreadable' }
      }
      const envelope = raw as Record<string, unknown> | null
      if (envelope !== null && typeof envelope === 'object' && envelope.state === 'available'
        && envelope.board !== null && typeof envelope.board === 'object') {
        return { state: 'available', board: envelope.board as CandidateBoardData }
      }
      const reasonCode = typeof envelope?.reasonCode === 'string' ? envelope.reasonCode : 'candidate-board-unavailable'
      return { state: 'unavailable', reasonCode }
    },
    async detail(id: string): Promise<CandidateDetailResult> {
      let raw: unknown
      try {
        raw = await invokeRegisteredMethod(CANDIDATE_IPC_METHODS.candidateDetail, { id })
      } catch {
        return { state: 'unavailable', reasonCode: 'candidate-detail-unreadable' }
      }
      const envelope = raw as Record<string, unknown> | null
      if (envelope !== null && typeof envelope === 'object' && envelope.state === 'available') {
        return { state: 'available', candidate: (envelope.candidate ?? null) as CandidateDetail | null }
      }
      const reasonCode = typeof envelope?.reasonCode === 'string' ? envelope.reasonCode : 'candidate-detail-unavailable'
      return { state: 'unavailable', reasonCode }
    }
  })
}
