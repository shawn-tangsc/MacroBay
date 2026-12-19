/** 搬迁适配壳：本体在 capabilities/briefing/service/dailyBriefingSource.ts；产品源注册表/作业表/源问题判定端口在这里注入，C8 收口删壳。 */
import {
  createDailyBriefingSource as capabilityCreate,
  type BriefingSourceIssuePolicy,
  type DailyBriefingSourceDeps as CapabilityDeps
} from '@capabilities/briefing'
import { sourceJobIds } from '../application/sourceJobRegistration'
import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import { decideSourceIssue, silenceWindowFor } from '../application/sourceIssueNotifier'
import { declaredSourceIdsForFact } from './dailyBriefingReadingSources'

export type { NewsQuery, TimelineItem, BriefingAnalysisRepository, DailyBriefingPublicQuery } from '@capabilities/briefing'
export { readNews } from '@capabilities/briefing'

export type DailyBriefingSourceDeps = Omit<CapabilityDeps, 'declaredSourceIdsForFact' | 'sourceJobIds' | 'sourceIssuePolicy'>

const sourceIssuePolicy: BriefingSourceIssuePolicy = {
  sourceDefinitionOf: (sourceId) => {
    const definition = getIntelligenceSourceDefinition(sourceId)
    return definition === undefined ? undefined : { category: definition.category, displayName: definition.displayName }
  },
  decideSourceIssue,
  silenceWindowFor
}

export function createDailyBriefingSource(deps: DailyBriefingSourceDeps) {
  return capabilityCreate({ ...deps, declaredSourceIdsForFact, sourceJobIds, sourceIssuePolicy })
}
