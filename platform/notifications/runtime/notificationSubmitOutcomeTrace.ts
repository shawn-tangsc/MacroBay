import type { NotificationDiagnosticsSink, NotificationSubmitOutcome } from '../contracts/notificationContracts'
import { rejectionTraceLevel } from '../contracts/notificationSubmitRejection'

/**
 * 「提交成功了，但**什么都没发**」的两条路必须各留一行（2026-12-09）。
 *
 * 现场：一次分析结论提交返回成功（`merged`），没有新记录、没有 `push-payload`、
 * 没有 `push-delivery`——读者没收到，而日志里和「根本没提交」长得一模一样。
 *
 * 两条路按契约都**不重推**，所以它们不是缺陷：
 * - `merged`：去重键命中已有记录，次数 +1，不新建、不重推（契约 §16.3.4）；
 * - `collapsed`：当日写入额度用完，原文不落库、只更新聚合记录。
 *
 * 但「按设计不发」必须能查，否则读者问「为什么没收到」时，我们只能答「不知道」。
 * 只记闭集 id 与条数，不带正文（诊断行的边界与其它码一致）。
 */
export function traceSubmitNotDelivered(
  outcome: NotificationSubmitOutcome,
  input: { diagnostics: NotificationDiagnosticsSink; eventTypeId: string; at: string }
): void {
  if (outcome.kind === 'rejected') {
    // 被拒的痕（2026-11-08）：调用方普遍 `catch {}`，拒收原本三处都查不到。只留痕、不改行为。
    input.diagnostics({
      code: outcome.reason,
      level: rejectionTraceLevel(outcome.reason),
      eventTypeId: input.eventTypeId,
      at: input.at
    })
    return
  }
  if (outcome.kind === 'merged') {
    input.diagnostics({
      code: 'submit-merged',
      level: 'info',
      eventTypeId: input.eventTypeId,
      recordId: outcome.recordId,
      count: outcome.occurrenceCount,
      // 不许把「当日额度折进来」说成「去重键命中」：前者与键无关，读者正是因此收不到新的那条。
      reason: outcome.mergedBy ?? 'dedupe-key-matched',
      at: input.at
    })
    return
  }
  if (outcome.kind === 'collapsed') {
    input.diagnostics({
      code: 'submit-collapsed',
      level: 'info',
      eventTypeId: input.eventTypeId,
      recordId: outcome.aggregateRecordId,
      count: outcome.collapsedCount,
      reason: 'daily-cap-folded',
      at: input.at
    })
  }
}
