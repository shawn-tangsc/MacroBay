import type { CandidatePoolDeleteResult } from '../contracts/candidateWrite'
import { currentCandidateToolPort } from './candidateToolPorts'

export type CandidatePoolDelete = (candidateId: string) => Promise<CandidatePoolDeleteResult>

/**
 * §9.53 候选卡右键「删除」入口：端口未接→not-wired；空/非字符串 candidateId→failed；
 * 异常→failed（不抛给 IPC）；其余转发 store 的固定结果码，不传 reason/身份。
 */
export function createCandidatePoolDelete(): CandidatePoolDelete {
  return async (candidateId: string): Promise<CandidatePoolDeleteResult> => {
    const port = currentCandidateToolPort()
    if (port === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'candidates-not-wired' })
    if (typeof candidateId !== 'string' || candidateId.trim() === '') {
      return Object.freeze({ ok: false, code: 'failed', detail: 'candidateId' })
    }
    try {
      return await port.discardPooledCandidateByUser(candidateId.trim())
    } catch {
      return Object.freeze({ ok: false, code: 'failed' })
    }
  }
}
