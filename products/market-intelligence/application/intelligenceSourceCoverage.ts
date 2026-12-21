/**
 * 产品侧薄装配（application 第十二批）：来源覆盖视图机制已迁入
 * `capabilities/data-sources/application/intelligenceSourceCoverage.ts`；
 * 这里注入本产品源注册表与 macro-research 的新鲜度窗口。
 */
import '../service/intelligence/application/sourceRegistryConfiguration'
import {
  buildSourceCoverage as buildBase,
  type IntelligenceSourceCoverageAction,
  type IntelligenceSourceCoverageView,
  type IntelligenceSourceProductionState
} from '@capabilities/data-sources'
import type { IntelligenceSourceProfile } from '@capabilities/data-sources'
import { resolveMacroFreshnessWindowMs } from '@capabilities/macro-research'

export type {
  IntelligenceSourceCoverageAction,
  IntelligenceSourceCoverageView,
  IntelligenceSourceProductionState
}

export function buildSourceCoverage(input: {
  profileById: Map<string, IntelligenceSourceProfile>
  pipeline: Parameters<typeof buildBase>[0]['pipeline']
}): IntelligenceSourceCoverageView[] {
  return buildBase(input, (sourceId, adapterConfig) =>
    resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined))
}
