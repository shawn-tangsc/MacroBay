import {
  containsUnsafeOutput as containsUnsafeOutputWithPolicy,
  formatUnsafeOutputRedaction as formatUnsafeOutputRedactionWithMarker,
  isPlainRecord,
  redactUnsafeOutput as redactUnsafeOutputWithPolicy,
  type AnalysisOutputRedaction
} from '@platform/ai/analysis-run/validation/outputRedaction'
import { marketAnalysisUnsafeOutputPolicy } from './analysisConstants'

export { isPlainRecord }
export type { AnalysisOutputRedaction }

/** 违禁模式与替换串仍归产品和能力；机制在平台，这里按本产品策略调用。 */
export function redactUnsafeOutput(value: unknown): { value: unknown; redactions: readonly AnalysisOutputRedaction[] } {
  return redactUnsafeOutputWithPolicy(value, marketAnalysisUnsafeOutputPolicy)
}

export function containsUnsafeOutput(value: unknown): boolean {
  return containsUnsafeOutputWithPolicy(value, marketAnalysisUnsafeOutputPolicy)
}

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

export function formatUnsafeOutputRedaction(runId: string, redactions: readonly AnalysisOutputRedaction[]): string {
  return formatUnsafeOutputRedactionWithMarker(runId, redactions, 'MI_ANALYSIS_REDACTION')
}
