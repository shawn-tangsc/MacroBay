import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'

/**
 * 当日写入上限触发时的**落库与留痕**（2026-12-11）。
 *
 * 用户要求删掉「同类通知较多」空壳记录：它没有正文、没有动作、点不动，读者看不出发生了什么。
 * 现在只做两件事——更新计数、记一行带计数的诊断；原文与空壳行都不留。
 */
export async function discardOverCap(input: {
  eventTypeId: string
  used: number
  now: string
  persistCounters: () => Promise<void>
  notifyChanged: () => void
  diagnostics: NotificationDiagnosticsSink
}): Promise<void> {
  await input.persistCounters()
  input.notifyChanged()
  input.diagnostics({
    code: 'submit-collapsed',
    level: 'info',
    eventTypeId: input.eventTypeId,
    count: input.used,
    reason: 'daily-cap-discarded',
    at: input.now
  })
}
