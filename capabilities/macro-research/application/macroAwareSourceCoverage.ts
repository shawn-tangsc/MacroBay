import {
  buildSourceCoverage as buildBase,
  type IntelligenceSourceProfile,
  type IntelligenceSourceCoverageView
} from '@capabilities/data-sources'

import { resolveMacroFreshnessWindowMs } from './macroSourceHealth'

/** 来源覆盖构建：把宏观源的新鲜度窗口（macro-research 自己的政策）注入 data-sources 的覆盖构建。 */
export function buildSourceCoverageWithMacroFreshness(input: {
  profileById: Map<string, IntelligenceSourceProfile>
  pipeline: Parameters<typeof buildBase>[0]['pipeline']
}): IntelligenceSourceCoverageView[] {
  return buildBase(input, (sourceId, adapterConfig) =>
    resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined))
}
