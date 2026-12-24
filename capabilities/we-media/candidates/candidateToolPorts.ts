import type { CandidateDetail, CandidateStatus } from '../contracts/candidate'
import type { CandidateContextInput, CandidateContextResult } from '../contracts/candidateContext'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateEnrichInput,
  CandidateEnrichResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import { requestCandidateGate } from './candidateJobPorts'
import type {
  CandidatePickMoveInput,
  CandidatePickMoveResult,
  CandidatePickableResult
} from '../store/candidatePick'
import type { CandidateDirectPickResult } from '../store/candidateDirectPick'

/** 候选工具（S3）用到的唯一写口/读口；由 `wirePostBoard` 在打开帖子库后接线。 */
export type CandidateToolPort = Readonly<{
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  enrichCandidate: (input: CandidateEnrichInput) => CandidateEnrichResult
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string; decidedByKind?: 'agent' | 'module' | 'user' | 'system' }>) => CandidateRetryResult
  candidateDetail: (id: string) => CandidateDetail | null
  candidateContext: (input: CandidateContextInput) => CandidateContextResult
  /** 候选当前状态与初读会话（read/decide 只认本次会话的待初读候选）。 */
  gateStateOf: (candidateId: string) => Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined
  /** S4：凭 pass 列出两池可挑候选。 */
  pickableCandidates: (pickPass: string) => CandidatePickableResult
  /** S4：校验 + 消耗 pass + 逐条 CAS pooled→picked。 */
  pickCandidates: (input: CandidatePickMoveInput) => CandidatePickMoveResult
  /** §9.12：候选卡右键用户点名直起单（不读不写 pickPass）。 */
  pickCandidateDirect: (input: Readonly<{ candidateId: string }>) => CandidateDirectPickResult
  attachPickedPost: (input: Readonly<{ postId: string; candidateIds: readonly string[] }>) => number
  openPostForCandidate: (input: Readonly<{ id: string; originRef: string }>) => 'opened' | 'existing'
  releasePickedCandidatesByPost: (postId: string) => number
  rollbackPick: (input: Readonly<{ pass?: string; candidateIds: readonly string[] }>) => number
  closePostWithoutPublish: (input: Readonly<{ postId: string; state: 'discarded' }>) => 'updated' | 'absent'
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
      // 新入池才入队初读；幂等重复（同 idempotencyKey）不重复入队。
      if (result.ok && !result.idempotent) requestCandidateGate()
      return result
    },
    // 补写不触达状态机；仅 rejected 热点的 worthy 一次性再初读会在成功时入队初读一次。
    enrichCandidate: (input) => {
      const result = port.enrichCandidate(input)
      if (result.ok && result.requeued === true) requestCandidateGate()
      return result
    },
    decideCandidate: (input) => {
      const result = port.decideCandidate(input)
      // 入池只进池：绝不自动入队挑选、不签 pass、不叫醒、不生成（用户 12-24：生成必须手动触发）。
      if (result.ok) requestCandidateGate()
      return result
    },
    retryCandidate: (input) => {
      const result = port.retryCandidate(input)
      if (result.ok) requestCandidateGate()
      return result
    },
    candidateDetail: (id) => port.candidateDetail(id),
    candidateContext: (input) => port.candidateContext(input),
    gateStateOf: (candidateId) => port.gateStateOf(candidateId),
    pickableCandidates: (pickPass) => port.pickableCandidates(pickPass),
    pickCandidates: (input) => port.pickCandidates(input),
    pickCandidateDirect: (input) => port.pickCandidateDirect(input),
    attachPickedPost: (input) => port.attachPickedPost(input),
    openPostForCandidate: (input) => port.openPostForCandidate(input),
    releasePickedCandidatesByPost: (postId) => port.releasePickedCandidatesByPost(postId),
    rollbackPick: (input) => port.rollbackPick(input),
    closePostWithoutPublish: (input) => port.closePostWithoutPublish(input)
  })
}

/**
 * 重启孤儿收口（工作记录已标失败之后）：把 publish_post 在编行移出 drafting（discarded → not-published），
 * 并把 picked 候选按当前有效期回 pooled/expired（留痕）；非候选单/非 picked 一律不动。
 */
export function settleOrphanedCandidateOrders(workKeys: readonly string[]): number {
  const port = currentPort
  if (port === undefined) return 0
  let released = 0
  for (const workKey of new Set(workKeys)) {
    try {
      port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
      released += port.releasePickedCandidatesByPost(workKey)
    } catch {
      // 一条收不了不挡后面；工作记录那一侧已留失败标记。
    }
  }
  return released
}
