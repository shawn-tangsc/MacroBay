import type { EvidenceClaim, FactClaim, Hypothesis, ReactionClaim } from '../contracts/analysisOutput'
import type { AnalysisSectionFields } from '../contracts/analysisOutputShape'
import { hasExactKeys, isBoundedCollectionOf, isBoundedTextOf } from './shapeGuards'

export { hasExactKeys }

/** 段落键表与上限由产品/能力策略传入；平台只拥有形状判据本身。 */
export type ClaimShapesPolicy = Readonly<{
  maximumCollectionItems: number
  maximumFieldCharacters: number
}>

export function isFactClaims(
  value: unknown,
  fields: AnalysisSectionFields,
  policy: ClaimShapesPolicy
): value is FactClaim[] {
  return isBoundedCollection(value, policy) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.factId, policy) && isBoundedText(item.statement, policy) && isNonEmptyStringCollection(item.evidenceRefIds, policy))
}

export function isHypotheses(
  value: unknown,
  fields: AnalysisSectionFields,
  policy: ClaimShapesPolicy
): value is Hypothesis[] {
  return isBoundedCollection(value, policy) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.statement, policy) && isNonEmptyStringCollection(item.evidenceRefIds, policy))
}

export function isReactionClaims(
  value: unknown,
  fields: AnalysisSectionFields,
  policy: ClaimShapesPolicy
): value is ReactionClaim[] {
  return isBoundedCollection(value, policy) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.statement, policy) && isNonEmptyStringCollection(item.factIds, policy) && isNonEmptyStringCollection(item.evidenceRefIds, policy))
}

/** 支撑证据与反向证据共用这一个判据，所以键表按段传进来。 */
export function isEvidenceClaims(
  fields: AnalysisSectionFields,
  policy: ClaimShapesPolicy
): (value: unknown) => value is EvidenceClaim[] {
  return (value: unknown): value is EvidenceClaim[] =>
    isBoundedCollection(value, policy) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
      isBoundedText(item.statement, policy) && isBoundedText(item.evidenceRefId, policy))
}

export function isBoundedCollection(value: unknown, policy: ClaimShapesPolicy): value is unknown[] {
  return isBoundedCollectionOf(value, policy.maximumCollectionItems)
}

export function isStringCollection(value: unknown, policy: ClaimShapesPolicy): value is string[] {
  return isBoundedCollection(value, policy) && value.every(item => isBoundedText(item, policy))
}

export function isNonEmptyStringCollection(value: unknown, policy: ClaimShapesPolicy): value is string[] {
  return isStringCollection(value, policy) && value.length > 0
}

export function isBoundedTextCollection(value: unknown, policy: ClaimShapesPolicy): value is string[] {
  return isStringCollection(value, policy)
}

export function isBoundedText(value: unknown, policy: ClaimShapesPolicy): value is string {
  return isBoundedTextOf(value, policy.maximumFieldCharacters)
}
