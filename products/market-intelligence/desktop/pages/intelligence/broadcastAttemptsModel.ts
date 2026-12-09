import type { MarketAnalysisBroadcastAttempt } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 播报复盘的**分组与排序**（界面设计 2026-12-09 签的形态，实现只在这里）。
 *
 * 两件事必须有唯一实现，否则「试了几次」会各算各的：
 * - **同一批**＝同一 `scheduledAt`（发布时刻）＋同一 `triggerMode`（手动/自动）。同一天同一时刻
 *   的两次自动播报是两批，不能合成一批；
 * - **第 k 次**只在批内算，按 `occurredAt`（提交时刻）升序、同刻按 id 定序——行数不等于次数，
 *   次数只能从这一列读。
 *
 * 批与批之间按**最近一次尝试**倒序（读者先看刚发生的那一批）；同刻按批键定序，保证稳定。
 */

export type BroadcastAttemptInBatch = MarketAnalysisBroadcastAttempt & Readonly<{ attemptNo: number }>

export type BroadcastAttemptBatch = Readonly<{
  /** `scheduledAt|triggerMode`：同一批的稳定身份。 */
  key: string
  scheduledAt: string
  triggerMode: 'manual' | 'auto'
  /** 批内按提交时刻升序，`attemptNo` 从 1 起。 */
  attempts: readonly BroadcastAttemptInBatch[]
  deliveredCount: number
  failedCount: number
}>

function batchKeyOf(attempt: MarketAnalysisBroadcastAttempt): string {
  return `${attempt.scheduledAt}|${attempt.triggerMode}`
}

function latestSubmittedAt(batch: BroadcastAttemptBatch): string {
  return batch.attempts[batch.attempts.length - 1]!.occurredAt
}

export function broadcastAttemptBatches(
  attempts: readonly MarketAnalysisBroadcastAttempt[]
): readonly BroadcastAttemptBatch[] {
  const grouped = new Map<string, MarketAnalysisBroadcastAttempt[]>()
  for (const attempt of attempts) {
    const key = batchKeyOf(attempt)
    const rows = grouped.get(key)
    if (rows === undefined) grouped.set(key, [attempt])
    else rows.push(attempt)
  }
  const batches = [...grouped.entries()].map(([key, rows]) => {
    const ordered = [...rows].sort((left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id))
    return Object.freeze({
      key,
      scheduledAt: ordered[0]!.scheduledAt,
      triggerMode: ordered[0]!.triggerMode,
      attempts: Object.freeze(ordered.map((row, index) =>
        Object.freeze({ ...row, attemptNo: index + 1 }))),
      deliveredCount: ordered.filter((row) => row.submitState === 'delivered').length,
      failedCount: ordered.filter((row) => row.submitState === 'failed').length
    })
  })
  return Object.freeze(batches.sort((left, right) =>
    latestSubmittedAt(right).localeCompare(latestSubmittedAt(left)) || left.key.localeCompare(right.key)))
}

/** 有一行是「我们做了但失败」就为真：决定复盘区默认展开。 */
export function broadcastAttemptsHaveFailure(attempts: readonly MarketAnalysisBroadcastAttempt[]): boolean {
  return attempts.some((attempt) => attempt.submitState === 'failed')
}
