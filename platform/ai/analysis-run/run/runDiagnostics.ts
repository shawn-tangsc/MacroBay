import {
  logRulesNotApplicable as logRulesNotApplicableOnPlatform,
  persistRunWithDiagnostics as persistRunWithDiagnosticsOnPlatform
} from '@platform/ai/analysis-run/run/diagnostics'

/**
 * 兼容层：留痕机制在平台，产品这里只提供自己的 marker 名（MI_* 是产品日志输出契约）。
 */
const markers = Object.freeze({
  ruleNotApplicable: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
  storageFailed: 'MI_ANALYSIS_STORAGE_FAILED'
} as const)

export function logRulesNotApplicable(runId: string, rules: readonly unknown[]): void {
  logRulesNotApplicableOnPlatform(markers, runId, rules)
}

export function persistRunWithDiagnostics(
  runId: string,
  persist: () => Promise<void>
): Promise<Readonly<{ ok: true }> | Readonly<{ ok: false; detail?: string }>> {
  return persistRunWithDiagnosticsOnPlatform(markers, runId, persist)
}
