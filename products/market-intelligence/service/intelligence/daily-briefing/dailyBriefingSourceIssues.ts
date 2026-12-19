/** 搬迁适配壳：本体在 capabilities/briefing/service/dailyBriefingSourceIssues.ts；产品源目录/静默判定在这里注入，C8 收口删壳。 */
import {
  readNewsSourceIssues as capabilityRead,
  type BriefingSourceIssuePolicy
} from '@capabilities/briefing'
import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import { decideSourceIssue, silenceWindowFor } from '../application/sourceIssueNotifier'

const policy: BriefingSourceIssuePolicy = {
  sourceDefinitionOf: (sourceId) => {
    const definition = getIntelligenceSourceDefinition(sourceId)
    return definition === undefined ? undefined : { category: definition.category, displayName: definition.displayName }
  },
  decideSourceIssue,
  silenceWindowFor
}

export function readNewsSourceIssues(input: Omit<Parameters<typeof capabilityRead>[0], 'policy'>) {
  return capabilityRead({ ...input, policy })
}
