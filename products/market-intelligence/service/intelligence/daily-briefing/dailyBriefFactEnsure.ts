/** 搬迁适配壳：本体在 capabilities/briefing/service/dailyBriefFactEnsure.ts；产品源注册表读口在这里注入，C8 收口删壳。 */
import {
  createDailyBriefFactEnsure as capabilityCreate,
  declaredSourceIdsForFact as declaredSourceIds,
  type DailyBriefFactEnsureDeps as CapabilityDeps
} from '@capabilities/briefing'
import type { MarketFactId } from '@capabilities/briefing/browser'
import { allSources } from '../application/providerRegistry'

export { dailyBriefCoreFactEnsurePolicy, isDailyBriefCoreFactMetric } from '@capabilities/briefing'
export type { DailyBriefCoreFactMetric, DailyBriefCoreFactEnsureResult, DailyBriefFactEnsure } from '@capabilities/briefing'

export type DailyBriefFactEnsureDeps = Omit<CapabilityDeps, 'declaredSourceIdsForFact'>

export function createDailyBriefFactEnsure(deps: DailyBriefFactEnsureDeps) {
  return capabilityCreate({
    ...deps,
    declaredSourceIdsForFact: (factId: MarketFactId) => declaredSourceIds(allSources(), factId)
  })
}
