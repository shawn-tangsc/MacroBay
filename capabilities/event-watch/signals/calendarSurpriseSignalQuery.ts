import type { ModuleSignalQuery } from '@capabilities/shared-contracts'
import { firstSeenReleaseWindowMs, withRuleWindow } from '@capabilities/shared-contracts'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { MacroCalendarProviderObservation } from '../macro-calendar/marketCalendarObservationNormalization'
import { calendarSurpriseSignals, calendarUnavailableSignals } from './calendarSurpriseSignals'

/**
 * 日历惊喜这条腿的读口：读的就是日历卡的观察值，判的是本窗口内的意外。
 *
 * 两件事刻意不在这里决定：哪些发布算惊喜归 `providerReleaseSurprisePolicy`，哪些是「这一次」的
 * 发布沿用分析判新释放的同一 24 小时界——一个月首次同步不能把三周前的惊喜重放到今天的牌子上。
 *
 * 基线故意是 `null`：这份读没有上一次快照可比，「还没判」不等于「变了」。
 */
export function createCalendarSignalQuery(deps: Readonly<{
  readObservations: (input: Readonly<{ asOf: string }>) => Promise<readonly MacroCalendarProviderObservation[]>
}>): ModuleSignalQuery<ModuleSignalModuleId> {
  return {
    async query(input) {
      try {
        const observations = await deps.readObservations({ asOf: input.asOf })
        const recent = observations.filter(observation => isRecentRelease(observation, input.asOf))
        return withRuleWindow(calendarSurpriseSignals({ observations: recent, previous: null, previousAsOf: null, asOf: input.asOf }), 1)
      } catch {
        // A failed read is reported as failed; an empty list would claim the market was quiet.
        return withRuleWindow(calendarUnavailableSignals(input.asOf), 1)
      }
    }
  }
}

/** The same window the analysis uses to decide a release is new, not a second number. */
function isRecentRelease(observation: MacroCalendarProviderObservation, asOf: string): boolean {
  const scheduledAt = Date.parse(observation.scheduledAt ?? '')
  if (!Number.isFinite(scheduledAt)) return false
  return Math.abs(Date.parse(asOf) - scheduledAt) <= firstSeenReleaseWindowMs
}
