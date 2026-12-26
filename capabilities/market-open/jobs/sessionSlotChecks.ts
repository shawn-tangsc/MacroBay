import { MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY } from '../contracts/triggerKeys'
import { marketOpenSchedulePolicy } from './sessionSlotSchedule'
import type { SessionSlotInstant } from './dailyOpenSlot'

/**
 * 酉鸡 08:00 单档的槽位判据（从已有运行行回答，不建第二份计数器）。
 *
 * - delivered：该档窗口内（08:00–10:00）有一次 `schedule.daily.open` 运行成功；
 * - abandoned：过了 10:00 且试过但没成；
 * - attemptsToday：该档窗口内 `schedule.daily.open` 运行行数（= 尝试次数）。
 * 旧三场同样按 triggerKey 匹配不到，自然不计入。
 */
export type SessionSlotCheckSources = Readonly<{
  now: () => string
  listRuns: () => readonly Readonly<{ triggerKey: string; status: string; queuedAt: string }>[]
  listEventGroups: () => readonly Readonly<{ id: string }>[]
  listTriggerLedger: (eventGroupId: string) => readonly Readonly<{ triggerKey: string; decision: string; createdAt: string }>[]
}>

const inSlotWindow = (run: Readonly<{ queuedAt: string }>, instant: SessionSlotInstant): boolean => {
  const ms = Date.parse(run.queuedAt)
  return Number.isFinite(ms) && ms >= instant.atMs && ms < instant.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs
}

export function createSessionSlotChecks(deps: SessionSlotCheckSources) {
  return {
    isDelivered(instant: SessionSlotInstant): boolean {
      return deps.listRuns().some(run =>
        run.triggerKey === MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY && run.status === 'succeeded' && inSlotWindow(run, instant))
    },
    isAbandoned(instant: SessionSlotInstant): boolean {
      if (Date.parse(deps.now()) - instant.atMs <= marketOpenSchedulePolicy.dailyCutoffAfterMs) return false
      return deps.listRuns().some(run => run.triggerKey === MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY && inSlotWindow(run, instant))
    },
    attemptsToday(instant: SessionSlotInstant): number {
      return deps.listRuns().filter(run =>
        run.triggerKey === MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY && inSlotWindow(run, instant)).length
    }
  }
}
