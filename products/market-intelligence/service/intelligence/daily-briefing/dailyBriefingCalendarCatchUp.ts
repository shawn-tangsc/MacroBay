/** 搬迁适配壳：本体在 capabilities/briefing/service/dailyBriefingCalendarCatchUp.ts；产品源作业 id 表在这里注入，C8 收口删壳。 */
import {
  briefingCalendarCatchUpSourceIds as capabilitySourceIds,
  ensureCalendarFreshForRun as capabilityEnsure,
  type BriefingCalendarCatchUpDeps as CapabilityDeps
} from '@capabilities/briefing'
import { sourceJobIds } from '../application/sourceJobRegistration'

export { BRIEFING_CALENDAR_CATCH_UP_TIMEOUT_MS, isFreshAt } from '@capabilities/briefing'
export type { BriefingCalendarCatchUp, BriefingCalendarFreshnessReading } from '@capabilities/briefing'

export type BriefingCalendarCatchUpDeps = Omit<CapabilityDeps, 'sourceJobIds'>

export function briefingCalendarCatchUpSourceIds(registeredDefinitionIds: ReadonlySet<string>): readonly string[] {
  return capabilitySourceIds(registeredDefinitionIds, sourceJobIds)
}

export function ensureCalendarFreshForRun(deps: BriefingCalendarCatchUpDeps) {
  return capabilityEnsure({ ...deps, sourceJobIds })
}
