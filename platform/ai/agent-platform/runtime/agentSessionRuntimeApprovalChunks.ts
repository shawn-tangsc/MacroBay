import type { ToolApprovalDecision } from './policy'
import {
  createToolApprovalResolvedChunk,
  isApprovalChunk,
  isApprovalResolvedChunk
} from './agentSessionRuntimeChunks'
import type { AgentRuntimeSessionChunk, AgentSessionToolApproval } from './runtimeTypes'

/**
 * 审批相关的运行时 chunk 收口。
 *
 * 从 `AgentSessionRuntimeService` 里抽出来的原因只有体积：这一组函数只做**一次 Map 变换**
 * （把「等待确认」的块换成「已裁决」的块，或清掉它们），不读时钟、不看会话状态、不碰库，
 * 所以可以脱离运行时单独推演。服务那一侧只保留「什么时候调它」。
 *
 * 两条口径跟着搬过来，别在调用点重新判：
 * ① 裁决过的块一定落在**末尾**，界面按数组顺序画，所以「等待确认 → 已裁决」是同一条的形状变化，
 *    不是多出一条。
 * ② 一个会话的块清空时**删键**而不是留一个空数组：`getSnapshot()` 直接把这张表摊给渲染层，
 *    空数组会让界面以为「这个会话有过程块但都是空的」。
 */
export type RuntimeChunkBuckets = Map<string, AgentRuntimeSessionChunk[]>

/** 把某个审批的「等待确认」块换成「已裁决」块（同一 approvalId 的旧块先去掉）。 */
export function replaceApprovalRequestWithResolvedChunk(
  buckets: RuntimeChunkBuckets,
  pending: AgentSessionToolApproval,
  decision: ToolApprovalDecision
): void {
  const current = buckets.get(pending.sessionId) ?? []
  const resolvedChunk = createToolApprovalResolvedChunk(pending, decision)
  const next = [
    ...current.filter(
      (candidate) =>
        !(isApprovalChunk(candidate) && candidate.approvalId === pending.approvalId) &&
        !(isApprovalResolvedChunk(candidate) && candidate.approvalId === pending.approvalId)
    ),
    resolvedChunk
  ]
  buckets.set(pending.sessionId, next)
}

/** 只移除「等待确认」那块，不放一条已裁决块（用于审批根本没走完的场景）。 */
export function removeChunkByApprovalId(
  buckets: RuntimeChunkBuckets,
  sessionId: string,
  approvalId: string
): void {
  const current = buckets.get(sessionId)
  if (!current) return
  const next = current.filter((candidate) => !isApprovalChunk(candidate) || candidate.approvalId !== approvalId)
  if (next.length === 0) {
    buckets.delete(sessionId)
    return
  }
  buckets.set(sessionId, next)
}

/** 一批审批被同一条理由收口（会话停止 / 运行时退出）：按会话分组各换一次。 */
export function replacePendingApprovalsWithResolvedChunks(
  buckets: RuntimeChunkBuckets,
  pendingApprovals: readonly AgentSessionToolApproval[],
  message: string
): void {
  const pendingBySession = new Map<string, AgentSessionToolApproval[]>()
  for (const pending of pendingApprovals) {
    const current = pendingBySession.get(pending.sessionId) ?? []
    current.push(pending)
    pendingBySession.set(pending.sessionId, current)
  }
  for (const [sessionId, approvals] of pendingBySession.entries()) {
    replaceSessionApprovalRequestsWithResolvedChunks(buckets, sessionId, approvals, message)
  }
}

/** 一个会话里的审批块全部换成「已拒绝」，其余块保留。 */
export function replaceSessionApprovalRequestsWithResolvedChunks(
  buckets: RuntimeChunkBuckets,
  sessionId: string,
  pendingApprovals: readonly AgentSessionToolApproval[],
  message: string
): void {
  const current = buckets.get(sessionId) ?? []
  const resolvedApprovalChunks = pendingApprovals.map((pending) =>
    createToolApprovalResolvedChunk(pending, {
      behavior: 'deny',
      message
    })
  )
  const next = [
    ...current.filter((candidate) => !isApprovalChunk(candidate)),
    ...resolvedApprovalChunks
  ]
  if (next.length === 0) {
    buckets.delete(sessionId)
    return
  }
  buckets.set(sessionId, next)
}

/** 一轮结束后只留审批那几种块（它们跨轮存在，其余块是这一轮的瞬时状态）。 */
export function clearRuntimeChunksForSession(buckets: RuntimeChunkBuckets, sessionId: string): void {
  const current = buckets.get(sessionId)
  if (!current) return
  const next = current.filter((chunk) => isApprovalChunk(chunk) || isApprovalResolvedChunk(chunk))
  if (next.length === 0) {
    buckets.delete(sessionId)
    return
  }
  buckets.set(sessionId, next)
}
