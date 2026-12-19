import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import {
  buildNewsAnalysisMessages as capabilityBuildNewsAnalysisMessages,
  newsPromptSchemaExample,
  type NewsPromptContext
} from '@capabilities/intelligence'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export { newsPromptSchemaExample, type NewsPromptContext }

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function buildNewsAnalysisMessages(
  snapshot: EvidenceSnapshot,
  significanceSignals: readonly unknown[] = [],
  session?: unknown,
  context: NewsPromptContext = { timeZone: 'UTC' }
): StructuredModelMessage[] {
  return capabilityBuildNewsAnalysisMessages(snapshot, significanceSignals, session, {
    ...context,
    vocabulary: context.vocabulary ?? analysisModelVocabulary
  })
}
