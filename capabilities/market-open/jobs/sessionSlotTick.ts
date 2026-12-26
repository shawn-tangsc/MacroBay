import { marketOpenSchedulePolicy } from './sessionSlotSchedule'
import { dueDailySlots, type SessionSlotInstant } from './dailyOpenSlot'

/**
 * 酉鸡 08:00 单档的 tick（2026-12-26 产品 G2 / 技术契约 §5）：每 5 分钟问一次「今天这一档该不该跑」。
 *
 * - 时刻：读者时区 08:00 → 08:05 → 08:15 最多三次整跑；任一成功发布即停；
 * - 10:00 截止：之后不发起（`dueDailySlots` 已按截止过滤）；
 * - 次数从运行行数（attemptsToday），不建第二份计数器；
 * - 旧三场退场：只服务 `schedule.daily.open`。
 */

export const analysisSlotTickPolicy = Object.freeze({
  version: 'marketAnalysisSlotTickPolicy.v3',
  intervalMs: marketOpenSchedulePolicy.dailyTickIntervalMs,
  /** 08:00 首跑 + 两次自动重试（08:05 / 08:15）。 */
  maxAttemptsPerPointPerDay: marketOpenSchedulePolicy.dailyAttemptOffsetsMs.length,
  attemptOffsetsMs: marketOpenSchedulePolicy.dailyAttemptOffsetsMs,
  cutoffAfterMs: marketOpenSchedulePolicy.dailyCutoffAfterMs,
  /** Ledger/log reason once the attempts are spent; the open is not retried again that day. */
  attemptsExhaustedReasonCode: 'slot-attempts-exhausted'
})

export type SlotTickOutcome = 'requested' | 'not-due' | 'no-anchor'

export type SlotTickResult = Readonly<{
  outcome: SlotTickOutcome
  /** The slots this tick spent a model call on, oldest first. */
  requested: readonly string[]
  /** Open slots that were due but could not be requested; the next tick inside the window retries. */
  deferred: readonly string[]
  /** Slots whose attempts for the day are spent: no further automatic retry. */
  exhausted: readonly string[]
}>

export type SlotTickDependencies = Readonly<{
  now: () => string
  /** 读者时区（主进程唯一提供者）；08:00 按它换算。 */
  timeZone: () => string
  /** Whether the slot already has a delivery: a run that succeeded inside its window. */
  isDelivered: (instant: SessionSlotInstant) => boolean
  /** Whether the slot tried inside its window, failed, and ran out of window: it is not retried. */
  isAbandoned?: (instant: SessionSlotInstant) => boolean
  /** How many attempts this slot has already had today, read from the runs those attempts wrote. */
  attemptsToday?: (instant: SessionSlotInstant) => number
  /** Goes through the ordinary request path, so the gate's budget, interval and ledger apply. */
  requestSlotAnalysis: (instant: SessionSlotInstant) => Promise<void>
  log: (message: string, metadata?: Readonly<Record<string, unknown>>) => Promise<void> | void
}>

export function createAnalysisSlotTick(dependencies: SlotTickDependencies) {
  return {
    async run(): Promise<SlotTickResult> {
      const now = dependencies.now()
      const nowMs = Date.parse(now)
      const due = dueDailySlots({
        now,
        timeZone: dependencies.timeZone(),
        isDelivered: dependencies.isDelivered,
        isAbandoned: dependencies.isAbandoned
      })
      if (due.length === 0) return { outcome: 'not-due', requested: [], deferred: [], exhausted: [] }
      const requested: string[] = []
      const deferred: string[] = []
      const exhausted: string[] = []
      for (const instant of due) {
        const attempts = dependencies.attemptsToday?.(instant) ?? 0
        if (attempts >= analysisSlotTickPolicy.maxAttemptsPerPointPerDay) {
          exhausted.push(instant.slot)
          await dependencies.log('Market analysis daily slot skipped: attempts exhausted.', {
            slot: instant.slot, reasonCode: analysisSlotTickPolicy.attemptsExhaustedReasonCode, attempts
          })
          continue
        }
        // 首次/重试的到点时刻（08:00 / 08:05 / 08:15）：没到下一次重试时刻就不发起。
        const offset = analysisSlotTickPolicy.attemptOffsetsMs[attempts] ?? 0
        if (Number.isFinite(nowMs) && nowMs < instant.atMs + offset) continue
        if (Number.isFinite(nowMs) && nowMs >= instant.atMs + analysisSlotTickPolicy.cutoffAfterMs) continue
        try {
          await dependencies.requestSlotAnalysis(instant)
          requested.push(instant.slot)
        } catch {
          deferred.push(instant.slot)
        }
      }
      return {
        outcome: requested.length > 0 ? 'requested' : 'not-due',
        exhausted,
        requested,
        deferred
      }
    }
  }
}
