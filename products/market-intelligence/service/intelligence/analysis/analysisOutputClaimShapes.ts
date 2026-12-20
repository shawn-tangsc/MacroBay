import type { EvidenceClaim, FactClaim, Hypothesis, ReactionClaim } from '@capabilities/briefing/browser'
import {
  marketAnalysisSectionFields,
  type AnalysisSectionFields
} from '@capabilities/briefing/browser'
import {
  isBoundedCollection as platformIsBoundedCollection,
  isBoundedText as platformIsBoundedText,
  isBoundedTextCollection as platformIsBoundedTextCollection,
  isEvidenceClaims as platformIsEvidenceClaims,
  isFactClaims as platformIsFactClaims,
  isHypotheses as platformIsHypotheses,
  isNonEmptyStringCollection as platformIsNonEmptyStringCollection,
  isReactionClaims as platformIsReactionClaims,
  isStringCollection as platformIsStringCollection,
  type ClaimShapesPolicy
} from '@platform/ai/analysis-run/validation/outputClaimShapes'
import { marketAnalysisValidationPolicy } from './analysisConstants'

/**
 * 产品策略绑定：段落键表与上限来自 `marketAnalysisSectionFields` / `analysisConstants`，
 * 形状判据骨架在平台 `validation/outputClaimShapes`。导出签名保持不变。
 */
export { hasExactKeys } from '@platform/ai/analysis-run/validation/outputClaimShapes'

const policy: ClaimShapesPolicy = Object.freeze({
  maximumCollectionItems: marketAnalysisValidationPolicy.maximumCollectionItems,
  maximumFieldCharacters: marketAnalysisValidationPolicy.maximumFieldCharacters
})

export function isFactClaims(value: unknown): value is FactClaim[] {
  return platformIsFactClaims(value, marketAnalysisSectionFields.knownFacts, policy)
}

export function isHypotheses(value: unknown): value is Hypothesis[] {
  return platformIsHypotheses(value, marketAnalysisSectionFields.transmissionHypotheses, policy)
}

export function isReactionClaims(value: unknown): value is ReactionClaim[] {
  return platformIsReactionClaims(value, marketAnalysisSectionFields.marketReaction, policy)
}

export function isEvidenceClaims(fields: AnalysisSectionFields): (value: unknown) => value is EvidenceClaim[] {
  return platformIsEvidenceClaims(fields, policy)
}

export function isBoundedCollection(value: unknown): value is unknown[] {
  return platformIsBoundedCollection(value, policy)
}

export function isStringCollection(value: unknown): value is string[] {
  return platformIsStringCollection(value, policy)
}

export function isNonEmptyStringCollection(value: unknown): value is string[] {
  return platformIsNonEmptyStringCollection(value, policy)
}

export function isBoundedTextCollection(value: unknown): value is string[] {
  return platformIsBoundedTextCollection(value, policy)
}

export function isBoundedText(value: unknown): value is string {
  return platformIsBoundedText(value, policy)
}
