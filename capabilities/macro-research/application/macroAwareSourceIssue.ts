import {
  decideSourceIssue as decideBase,
  decideSourceIssues as decideBaseIssues,
  type SourceIssueSnapshot
} from '@capabilities/data-sources'

import { resolveMacroFreshnessWindowMs } from './macroSourceHealth'

function macroFreshnessWindow(
  sourceId: string,
  adapterConfig: Readonly<Record<string, unknown>> | undefined
): number | undefined {
  return resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined)
}

/** 来源问题判定：把宏观源的新鲜度窗口（macro-research 自己的政策）注入 data-sources 的判定。 */
export function decideSourceIssueWithMacroFreshness(input: SourceIssueSnapshot, defaultFreshnessMs: number) {
  return decideBase(input, defaultFreshnessMs, macroFreshnessWindow)
}

export function decideSourceIssuesWithMacroFreshness(input: SourceIssueSnapshot, defaultFreshnessMs: number) {
  return decideBaseIssues(input, defaultFreshnessMs, macroFreshnessWindow)
}
