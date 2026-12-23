import { hasExactKeys, isBoundedCollection, isBoundedText, isBoundedTextCollection, isNonEmptyStringCollection, type ClaimShapesPolicy } from './outputClaimShapes'
import { isPlainRecord } from './shapeGuards'

export type AnalysisShapeDefect = `shape:${string}`

export type OutputValidatorSectionFields = Readonly<{
  knownFacts: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  transmissionHypotheses: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  marketReaction: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  supportingEvidence: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  counterEvidence: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  scenarios: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  directions: Readonly<{ required: readonly string[]; optional: readonly string[] }>
  nextCatalysts: Readonly<{ required: readonly string[]; optional: readonly string[] }>
}>

export type OutputShapeConfig = Readonly<{
  maximumFieldCharacters: number
  maximumCollectionItems: number
  scenarioHorizons: readonly string[]
  directionHorizons: readonly string[]
  analysisDirectionKeys: readonly string[]
  directionAdviceKeys: readonly string[]
  directionConfidences: readonly string[]
  modelPredictionStatus: string
  scenarioAssets: readonly string[]
  sectionFields: OutputValidatorSectionFields
  conclusionWrittenKeys: readonly string[]
  topLevelKeys: readonly string[]
  requiredOutputKeys: readonly string[]
  /**
   * 本档有没有方向题：false 时 conclusion.direction 与顶层 directions 可省、可空；
   * 若仍出现，字段形状与五词闭集照查。缺省 true（旧档行为不变）。
   */
  directionRequired?: boolean
}>

export function shapePolicyOf(config: OutputShapeConfig): ClaimShapesPolicy {
  return {
    maximumCollectionItems: config.maximumCollectionItems,
    maximumFieldCharacters: config.maximumFieldCharacters
  }
}

export function topLevelShapeDefect(value: unknown, config: OutputShapeConfig): AnalysisShapeDefect | undefined {
  if (!isPlainRecord(value)) return 'shape:not-an-object'
  const present = Object.keys(value)
  const requiredKeys = config.directionRequired === false
    ? config.requiredOutputKeys.filter((key) => key !== 'directions')
    : config.requiredOutputKeys
  const missing = requiredKeys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key))
  const extra = present.filter((key) => !config.topLevelKeys.includes(key))
  if (missing.length === 0 && extra.length === 0 && present.length <= config.topLevelKeys.length) return undefined
  const details = [
    ...missing.map((key) => `missing-${key}`),
    ...extra.slice(0, 5).map((key) => `extra-${key}`)
  ]
  return `shape:top-level:${details.join(',') || 'unknown'}`
}

export function factEvidenceMismatchHint(
  knownFacts: readonly Readonly<{ factId: string; statement: string; evidenceRefIds: readonly string[] }>[],
  snapshot: Readonly<{ facts: readonly Readonly<{ factId: string; evidenceRefId?: string | null }>[] }>,
  handles: Readonly<{ fact: ReadonlyMap<string, string>; evidence: ReadonlyMap<string, string> }>
): string | undefined {
  const factById = new Map(snapshot.facts.map(fact => [fact.factId, fact]))
  const evidenceRef = (id: string): string => handles.evidence.get(id) ?? id
  for (const claim of knownFacts) {
    const fact = factById.get(claim.factId)
    const expected = fact?.evidenceRefId
    if (expected === undefined || expected === null) continue
    if (claim.evidenceRefIds.includes(expected)) continue
    const who = handles.fact.get(claim.factId) ?? claim.factId
    const said = claim.evidenceRefIds.map(evidenceRef).join(' / ') || '（空）'
    return `knownFacts 里 ${who}「${claim.statement.slice(0, 40)}」应引用 ${evidenceRef(expected)}，实际引用了 ${said}`
  }
  return undefined
}

export function isConclusion(value: unknown, config: OutputShapeConfig, policy: ClaimShapesPolicy): boolean {
  if (!isPlainRecord(value)) return false
  const directionRequired = config.directionRequired !== false
  const requiredKeys = directionRequired
    ? config.conclusionWrittenKeys
    : config.conclusionWrittenKeys.filter((key) => key !== 'direction')
  if (!hasExactKeys(value, requiredKeys, directionRequired ? [] : ['direction'])) return false
  const directionValid = value.direction === undefined
    ? !directionRequired
    : typeof value.direction === 'string' && config.analysisDirectionKeys.includes(value.direction)
  return directionValid
    && isBoundedText(value.summary, policy)
    && isBoundedText(value.change, policy)
    && isBoundedText(value.causalChain, policy)
    && isBoundedTextCollection(value.conditions, policy)
    && (value.macro === null || isBoundedText(value.macro, policy))
    && (value.evidenceStrength === null || isBoundedText(value.evidenceStrength, policy))
    && isBoundedTextCollection(value.dataGaps, policy)
}

export function isScenarios(value: unknown, config: OutputShapeConfig, policy: ClaimShapesPolicy): boolean {
  const fields = config.sectionFields.scenarios
  return isBoundedCollection(value, policy) && value.every((item) => !isPlainRecord(item) ? false : (
    hasExactKeys(item, fields.required, fields.optional)
    && typeof item.asset === 'string' && config.scenarioAssets.includes(item.asset)
    && typeof item.horizon === 'string' && config.scenarioHorizons.includes(item.horizon)
    && isBoundedText(item.baseCase, policy)
    && isBoundedTextCollection(item.conditions, policy) && item.conditions.length > 0
    && isInvalidation(item.invalidation, policy)
    && item.status === config.modelPredictionStatus
  ))
}

function isInvalidation(value: unknown, policy: ClaimShapesPolicy): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.kind === 'fact') {
    return hasExactKeys(record, ['kind', 'factId', 'relation', 'statement']) &&
      isBoundedText(record.factId, policy) && (record.relation === 'below' || record.relation === 'above') && isBoundedText(record.statement, policy)
  }
  if (record.kind === 'instant') {
    return hasExactKeys(record, ['kind', 'at', 'statement']) && isCanonicalInstant(record.at) && isBoundedText(record.statement, policy)
  }
  return false
}

function isCanonicalInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
}

export function isDirections(value: unknown, config: OutputShapeConfig, policy: ClaimShapesPolicy): boolean {
  const fields = config.sectionFields.directions
  return isBoundedCollection(value, policy) && value.every((item) => !isPlainRecord(item) ? false : (
    hasExactKeys(item, fields.required, fields.optional)
    && typeof item.horizon === 'string' && config.directionHorizons.includes(item.horizon)
    && typeof item.direction === 'string' && config.analysisDirectionKeys.includes(item.direction)
    && isBoundedText(item.rationale, policy)
    && typeof item.confidence === 'string' && config.directionConfidences.includes(item.confidence)
    && isNonEmptyStringCollection(item.evidenceRefIds, policy)
  ))
}

export function hasCompleteDirectionHorizons(
  directions: readonly Readonly<{ horizon: string }>[],
  config: OutputShapeConfig
): boolean {
  const horizons = directions.map(entry => entry.horizon)
  return horizons.length === config.directionHorizons.length
    && new Set(horizons).size === horizons.length
    && config.directionHorizons.every(horizon => horizons.includes(horizon))
}

export function isCatalysts(value: unknown, config: OutputShapeConfig, policy: ClaimShapesPolicy): boolean {
  const fields = config.sectionFields.nextCatalysts
  return isBoundedCollection(value, policy) && value.every((item) => {
    if (!isPlainRecord(item)) return false
    if (!hasExactKeys(item, fields.required, fields.optional)) return false
    return isBoundedText(item.statement, policy) && isNonEmptyStringCollection(item.evidenceRefIds, policy)
      && (item.calendarEventKey === undefined || isBoundedText(item.calendarEventKey, policy))
  })
}
