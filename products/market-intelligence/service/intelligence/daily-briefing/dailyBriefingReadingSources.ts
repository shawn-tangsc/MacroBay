/** 搬迁适配壳：本体在 capabilities/briefing/service/dailyBriefingReadingSources.ts；产品源注册表读口在这里注入，C8 收口删壳。 */
import {
  dailyBriefingEnabledFromProfiles as dailyBriefingEnabled,
  declaredSourceIdsForFact as declaredSourceIds,
  type DailyBriefingEnabledFlags
} from '@capabilities/briefing'
import type { MarketFactId } from '@capabilities/briefing/browser'
import { allSources } from '../application/providerRegistry'

export { DAILY_BRIEFING_SOURCE_IDS, ETF_FACT_ID, type BriefingSourceDeclaration } from '@capabilities/briefing'

export function declaredSourceIdsForFact(factId: MarketFactId): readonly string[] {
  return declaredSourceIds(allSources(), factId)
}

export function dailyBriefingEnabledFromProfiles(
  profiles: readonly Readonly<{ sourceId: string; enabled: boolean }>[] | undefined
): DailyBriefingEnabledFlags {
  return dailyBriefingEnabled(profiles, declaredSourceIdsForFact)
}
