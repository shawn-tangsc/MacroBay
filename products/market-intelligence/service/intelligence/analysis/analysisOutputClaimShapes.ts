import type { EvidenceClaim, FactClaim, Hypothesis, ReactionClaim } from '../../../contracts/marketAnalysisContracts'
import { marketAnalysisSectionFields, type AnalysisSectionFields } from '../../../contracts/analysisOutputSectionFields'
import { marketAnalysisValidationPolicy } from './analysisConstants'
import { isPlainRecord } from './analysisOutputRedaction'

/**
 * 模型输出里「一条记录认哪些键」的形状判据，从 `analysisOutputValidator` 抽出来（体积门禁）。
 *
 * 抽出的同时把键表的读法统一了：每段都从 `marketAnalysisSectionFields` 取，渲染侧读的是同一份。
 * 两边各抄一份的历史事故已经三次（`analysisKind`、`moduleId`、`nextCatalysts[].calendarEventKey`）。
 */

export function hasExactKeys(value: unknown, keys: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false
  const present = Object.keys(value)
  // 必填键一个不能少、可选键一个不能多：多出的键就是模型自造的字段，落库后没人读得懂。
  if (present.length < keys.length || present.length > keys.length + optional.length) return false
  if (!keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))) return false
  return present.every((key) => keys.includes(key) || optional.includes(key))
}

export function isFactClaims(value: unknown): value is FactClaim[] {
  // 键表与渲染侧同一份（`marketAnalysisSectionFields`）：这边多认一个键而读取端没跟上，
  // 整份摘要就变「读取失败」。
  const fields = marketAnalysisSectionFields.knownFacts
  return isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.factId) && isBoundedText(item.statement) && isNonEmptyStringCollection(item.evidenceRefIds))
}

export function isHypotheses(value: unknown): value is Hypothesis[] {
  const fields = marketAnalysisSectionFields.transmissionHypotheses
  return isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.statement) && isNonEmptyStringCollection(item.evidenceRefIds))
}

export function isReactionClaims(value: unknown): value is ReactionClaim[] {
  // 键表与渲染侧同一份；这边多认一个键、读取端没跟上，整份摘要就变「读取失败」。
  const fields = marketAnalysisSectionFields.marketReaction
  return isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isBoundedText(item.statement) && isNonEmptyStringCollection(item.factIds) && isNonEmptyStringCollection(item.evidenceRefIds))
}

/**
 * 支撑证据与反向证据共用这一个判据，所以键表按段传进来——两段各有一份条目，
 * 只读其中一份的写法会让另一段悄悄跟着走（那边改了这边不知道）。
 */
export function isEvidenceClaims(fields: AnalysisSectionFields): (value: unknown) => value is EvidenceClaim[] {
  return (value: unknown): value is EvidenceClaim[] =>
    isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
      isBoundedText(item.statement) && isBoundedText(item.evidenceRefId))
}

export function isBoundedCollection(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= marketAnalysisValidationPolicy.maximumCollectionItems
}

export function isStringCollection(value: unknown): value is string[] {
  return isBoundedCollection(value) && value.every(isBoundedText)
}

export function isNonEmptyStringCollection(value: unknown): value is string[] {
  return isStringCollection(value) && value.length > 0
}

export function isBoundedTextCollection(value: unknown): value is string[] {
  return isStringCollection(value)
}

export function isBoundedText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= marketAnalysisValidationPolicy.maximumFieldCharacters
}
