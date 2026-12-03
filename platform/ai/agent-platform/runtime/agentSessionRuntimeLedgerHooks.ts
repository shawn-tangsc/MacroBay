import { getAgentTextParts } from '../schemas/messageDataHelpers'
import type { AgentChatRuntimeRequest, AgentChatRuntimeResult } from './agentChatRuntime'
import type { AgentSessionApprovalDecisionInput, AgentSessionEventRecorder } from './agentSessionEventRecorder'
import type { AgentRuntimeStopReason, AgentSessionRuntimeTerminalStatus, AgentSessionToolApproval } from './runtimeTypes'

/**
 * 运行时 → 过程账本的适配层。
 *
 * 这一层只回答「这个运行时里的一次发生，对应账本哪几行」，把三处判断从
 * `AgentSessionRuntimeService` 里搬出来，让那个文件只留「什么时候调」：
 *
 * ```
 * 轮末      文本只在轮末记一次；paused 才带停止原因；error 只带错误文本
 * 审批      手机通道的拒绝是「通道策略」，不是读者裁决（decidedBy: 'channel'）
 * 收口      会话停止 / 运行时退出会把挂着的审批逐条记成拒绝
 * ```
 *
 * 这里不碰库、不看时钟：写入失败由 recorder 吞掉并留痕，所以这些函数不会抛。
 */

/** 轮末：成功 / 暂停 / 失败三条路的落账形状都在这一处定。 */
export function recordTurnEndFromResult(
  ledger: AgentSessionEventRecorder | undefined,
  input: {
    request: AgentChatRuntimeRequest
    turnId: string
    outcome: AgentSessionRuntimeTerminalStatus | null
    result: AgentChatRuntimeResult | null
    stopReason: AgentRuntimeStopReason | null | undefined
    errorMessage: string | null
  }
): void {
  if (!ledger) return
  const outcome: AgentSessionRuntimeTerminalStatus = input.outcome ?? 'error'
  const assistant = input.result?.assistantMessage ?? null
  ledger.recordTurnEnd({
    sessionId: input.request.sessionId,
    turnId: input.turnId,
    outcome,
    assistantText: assistant === null ? null : getAgentTextParts(assistant.data).join('\n'),
    modelId: assistant?.modelId ?? null,
    usage: assistant?.stats ?? null,
    // citations 今天**没有生产者**：现有驱动只回文本，不产出「我用了第几步」的结构化声明。
    // 记录器那边已经能校验并写这个字段（§3.7 ①），但这里不传 = 不写 = 界面不显示角标，
    // 这正是技术稿里「上游给不出结构化声明 → 退成不显示角标」那条。将来驱动给出声明时，
    // 在这里把它接上即可，**不许**为了「让角标出现」去从正文反解或替模型猜。
    stopReason: outcome === 'paused' && input.stopReason ? input.stopReason : null,
    // 只有「驱动/运行时直接抛」这条路才拿得到一句错误文本。正常返回但结果是失败状态时，
    // 说明文字就在那条 assistant 消息里（`assistant-text` 那行），这里不许另编一句。
    errorMessage: outcome === 'error' ? input.errorMessage : null
  })
}

/** 手机通道按策略当场收口：请求与裁决都记，裁决者是通道，不是读者。 */
export function recordChannelToolApproval(
  ledger: AgentSessionEventRecorder | undefined,
  input: { sessionId: string; turnId: string | null; approvalId: string; toolCallId: string; toolName: string },
  decision: { behavior: 'allow' | 'deny'; message?: string }
): void {
  if (!ledger) return
  ledger.recordApprovalRequest(input)
  ledger.recordApprovalDecision({
    ...input,
    decision: decision.behavior,
    source: 'channel',
    message: decision.behavior === 'deny' ? (decision.message ?? null) : null
  })
}

/**
 * 审批被「会话停止」或「运行时退出」收口时逐条记裁决。
 * 裁决者是这两条路径自己，不是读者——账本里不许写成读者点的。
 */
export function recordApprovalDenials(
  ledger: AgentSessionEventRecorder | undefined,
  input: {
    pendingApprovals: readonly AgentSessionToolApproval[]
    source: 'session-stop' | 'runtime-dispose'
    message: string
    turnIdFor: (sessionId: string) => string | null
  }
): void {
  if (!ledger || input.pendingApprovals.length === 0) return
  const rows: AgentSessionApprovalDecisionInput[] = input.pendingApprovals.map((pending) => ({
    sessionId: pending.sessionId,
    turnId: input.turnIdFor(pending.sessionId),
    approvalId: pending.approvalId,
    toolCallId: pending.toolCallId,
    toolName: pending.toolName,
    decision: 'deny',
    source: input.source,
    message: input.message
  }))
  for (const row of rows) ledger.recordApprovalDecision(row)
}
