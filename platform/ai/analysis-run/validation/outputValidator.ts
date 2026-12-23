import type { AnalysisContentNote } from '../run/contentNotes'
import { missingTriggerFocus, type TriggerFocus, type TriggerFocusOutput } from '../run/triggerFocus'
import { buildAnalysisReferenceMap, resolveAnalysisReferences } from '../prompt/referenceHandles'
import type { SnapshotTrigger } from '../contracts/analysisEvidence'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisValidateContext } from '../contracts/hooks'
import {
  createUnsafeOutputGuards,
  utf8Length,
  type AnalysisOutputRedaction,
  type UnsafeOutputGuardPolicy
} from './outputRedaction'
import { analysisValidationRules, type AnalysisNewsAnchor, type AnalysisRuleNotApplicable } from './rules'
import {
  isBoundedTextCollection,
  isEvidenceClaims,
  isFactClaims,
  isHypotheses,
  isNonEmptyStringCollection,
  isReactionClaims,
  type ClaimShapesPolicy
} from './outputClaimShapes'
import { hasKnownReferences } from './referenceRules'
import { readerVisibleTextRuleOf } from './readerVisibleText'
import {
  policyProbabilityDefect,
  untracedProsePercentageDefect,
  type ProbabilityCitationDefectPolicy,
  type ProbabilityEvidence,
  type ProseBearingOutput
} from './probabilityCitation'
import { runHookContentChecks, scenarioInvalidationsReferToSnapshot, type ContentCheckSlot } from './contentChecks'
import {
  factEvidenceMismatchHint,
  hasCompleteDirectionHorizons,
  isCatalysts,
  isConclusion,
  isDirections,
  isScenarios,
  shapePolicyOf,
  topLevelShapeDefect,
  type AnalysisShapeDefect,
  type OutputShapeConfig
} from './outputShapeValidators'

export type { AnalysisShapeDefect, OutputValidatorSectionFields } from './outputShapeValidators'

export type AnalysisOutputValidationTrigger = Readonly<{
  moduleId?: string | null
  triggerKey: string
  triggerEventKey?: string | null
  newsAnchor?: AnalysisNewsAnchor
  requireSessionPlan?: boolean
}>

export type OutputValidationEvidence = Readonly<{
  facts: readonly Readonly<{
    factId: string
    evidenceRefId?: string | null
    metric: string
    domain?: string
    subject?: string
    comparability?: string
    freshness?: string
    value?: unknown
    observedAt?: string | null
  }>[]
  evidenceRefs: readonly Readonly<{ evidenceRefId: string }>[]
  changeValues?: readonly number[]
  trigger?: SnapshotTrigger
}>

/** 结构/语言/脱敏骨架的策略与领域插槽；平台只做遍历与判定骨架，不内置任何领域词表。 */
export type OutputValidatorConfig = OutputShapeConfig & Readonly<{
  errorCodes: Readonly<{ invalidJson: string; invalidOutputSchema: string; missingEvidence: string }>
  maximumOutputBytes: number
  unsafeOutput: UnsafeOutputGuardPolicy
  internalReasonCodes: readonly string[]
  probabilityCitation: ProbabilityCitationDefectPolicy<string>
  contentChecks: readonly ContentCheckSlot[]
  isMarketReactionFact: (fact: Readonly<{ metric: string; freshness?: string; domain?: string; subject?: string; comparability?: string }>) => boolean
  extraShapeChecks?: readonly ((record: Record<string, unknown>, trigger: AnalysisOutputValidationTrigger | undefined) => string | undefined)[]
  divergencesShapeCheck?: (value: unknown, maximumCollectionItems: number) => boolean
}>

export type AnalysisOutputValidationResult<TValue = unknown> =
  | Readonly<{
    ok: true
    value: TValue
    redactions: readonly AnalysisOutputRedaction[]
    notApplicable?: readonly AnalysisRuleNotApplicable[]
    contentNotes?: readonly AnalysisContentNote[]
  }>
  | Readonly<{
    ok: false
    errorCode: string
    rule?: string
    detail?: string
    repairHint?: string
  }>

export function validateAnalysisOutput<TValue = unknown>(
  input: string,
  snapshot: OutputValidationEvidence,
  config: OutputValidatorConfig,
  focus?: TriggerFocus,
  trigger?: AnalysisOutputValidationTrigger,
  options?: Readonly<{ settleContent?: boolean }>
): AnalysisOutputValidationResult<TValue> {
  const shapePolicy: ClaimShapesPolicy = shapePolicyOf(config)
  const unsafeOutputGuards = createUnsafeOutputGuards(config.unsafeOutput)
  const contentNotes: AnalysisContentNote[] = []
  const contentProblems: { rule: string; detail?: string; repairHint?: string }[] = []
  const contentProblem = (rule: string, detail?: string, repairHint?: string): void => {
    if (options?.settleContent === true) contentNotes.push({ rule, ...(detail === undefined ? {} : { detail }) })
    else contentProblems.push({ rule, ...(detail === undefined ? {} : { detail }), ...(repairHint === undefined ? {} : { repairHint }) })
  }
  const invalidSchema = (rule?: string): AnalysisOutputValidationResult<TValue> => ({
    ok: false,
    errorCode: config.errorCodes.invalidOutputSchema,
    ...(rule ? { rule } : {})
  })
  const missingEvidence = (rule: string, detail?: string, repairHint?: string): AnalysisOutputValidationResult<TValue> => ({
    ok: false,
    errorCode: config.errorCodes.missingEvidence,
    rule,
    ...(detail ? { detail } : {}),
    ...(repairHint === undefined ? {} : { repairHint })
  })

  if (utf8Length(input) > config.maximumOutputBytes) return invalidSchema('shape:too-large')

  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return { ok: false, errorCode: config.errorCodes.invalidJson }
  }
  const topLevelDefect = topLevelShapeDefect(value, config)
  if (topLevelDefect) return invalidSchema(topLevelDefect)
  const { value: safeValue, redactions } = unsafeOutputGuards.redactUnsafeOutput(value)
  value = safeValue

  const record = value as Record<string, unknown>
  for (const extraCheck of config.extraShapeChecks ?? []) {
    const defect = extraCheck(record, trigger)
    if (defect !== undefined) return invalidSchema(defect)
  }

  const outputSections: readonly (readonly [string, (value: unknown) => boolean])[] = [
    ['conclusion', (section) => isConclusion(section, config, shapePolicy)],
    ['knownFacts', (section) => isFactClaims(section, config.sectionFields.knownFacts, shapePolicy)],
    ['transmissionHypotheses', (section) => isHypotheses(section, config.sectionFields.transmissionHypotheses, shapePolicy)],
    ['marketReaction', (section) => isReactionClaims(section, config.sectionFields.marketReaction, shapePolicy)],
    ['supportingEvidence', isEvidenceClaims(config.sectionFields.supportingEvidence, shapePolicy)],
    ['counterEvidence', isEvidenceClaims(config.sectionFields.counterEvidence, shapePolicy)],
    ['scenarios', (section) => isScenarios(section, config, shapePolicy)],
    ['directions', (section) => (config.directionRequired === false && section === undefined) || isDirections(section, config, shapePolicy)],
    ['nextCatalysts', (section) => isCatalysts(section, config, shapePolicy)],
    ['dataCaveats', (section) => isBoundedTextCollection(section, shapePolicy)],
    ['evidenceRefs', (section) => isNonEmptyStringCollection(section, shapePolicy)]
  ]
  const broken = outputSections.find(([key, valid]) => !valid(record[key]))
  if (broken) return invalidSchema(`shape:${broken[0]}`)
  if (record.divergences !== undefined
    && config.divergencesShapeCheck !== undefined
    && !config.divergencesShapeCheck(record.divergences, config.maximumCollectionItems)) return invalidSchema('shape:divergences')

  const factIds = new Set(snapshot.facts.map((fact) => fact.factId))
  const evidenceRefIds = new Set(snapshot.evidenceRefs.map((evidence) => evidence.evidenceRefId))
  const referenceMap = buildAnalysisReferenceMap(snapshot)
  const output = resolveAnalysisReferences(record as unknown as TValue, referenceMap) as unknown as Record<string, unknown> & {
    conclusion: ProseBearingOutput['conclusion']
    knownFacts: readonly Readonly<{ factId: string; statement: string; evidenceRefIds: readonly string[] }>[]
    transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    marketReaction: readonly Readonly<{ factIds: readonly string[]; evidenceRefIds: readonly string[] }>[]
    supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    scenarios: readonly Readonly<{ invalidation?: unknown }>[]
    directions?: readonly Readonly<{ horizon: string; direction: string; evidenceRefIds: readonly string[] }>[]
    nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    evidenceRefs: readonly string[]
  }

  const visibleRule = readerVisibleTextRuleOf(output, config.internalReasonCodes)
  if (visibleRule !== undefined) contentProblem(visibleRule)
  const directions = output.directions ?? []
  if ((config.directionRequired !== false || directions.length > 0) && !hasCompleteDirectionHorizons(directions, config)) {
    return invalidSchema(analysisValidationRules.directionHorizonsIncomplete)
  }
  if (!directions.every(entry => (config.directionAdviceKeys as readonly string[]).includes(entry.direction))) {
    return invalidSchema(analysisValidationRules.directionNotAllowed)
  }
  if (!directions.flatMap(entry => entry.evidenceRefIds).every(reference => evidenceRefIds.has(reference))) {
    contentProblem(analysisValidationRules.directionEvidenceMismatch)
  }
  if (!hasKnownReferences(output, factIds, evidenceRefIds)) contentProblem(analysisValidationRules.unknownReference)
  const evidenceByFact = new Map(snapshot.facts.map(fact => [fact.factId, fact.evidenceRefId]))
  const matchesFacts = (ids: readonly string[], refs: readonly string[]): boolean => {
    const expected = ids.map(id => evidenceByFact.get(id))
    return expected.every(ref => !!ref && refs.includes(ref)) && refs.every(ref => expected.includes(ref))
  }
  if (!output.knownFacts.every(claim => matchesFacts([claim.factId], claim.evidenceRefIds)) ||
    !output.marketReaction.every(claim => matchesFacts(claim.factIds, claim.evidenceRefIds))) {
    contentProblem(analysisValidationRules.factEvidenceMismatch, undefined,
      factEvidenceMismatchHint(output.knownFacts, snapshot, { fact: referenceMap.factHandleById, evidence: referenceMap.evidenceHandleById }))
  }
  const reactionFactIds = new Set(snapshot.facts.filter(fact => config.isMarketReactionFact(fact)).map(fact => fact.factId))
  if (!output.marketReaction.every(claim => claim.factIds.every(id => reactionFactIds.has(id)))) {
    contentProblem(analysisValidationRules.ineligibleMarketReaction)
  }

  const validationRun = {
    id: 'validation',
    analysisKind: 'market',
    moduleId: trigger?.moduleId ?? null,
    triggerKey: trigger?.triggerKey ?? 'manual.refresh',
    triggerEventKey: trigger?.triggerEventKey ?? null
  } as unknown as AnalysisRun
  const validationSnapshot = {
    id: 'validation',
    schemaVersion: 1,
    eventGroupId: 'validation',
    asOf: '',
    dataCutoff: '',
    snapshotHash: '',
    profileId: 'validation',
    facts: snapshot.facts,
    missingDomains: [],
    caveats: [],
    evidenceRefs: snapshot.evidenceRefs,
    sourceHealth: [],
    createdAt: '',
    policyVersion: '',
    ...(snapshot.trigger !== undefined
      ? { trigger: snapshot.trigger }
      : trigger?.newsAnchor?.state === 'anchor'
        ? { trigger: { source: 'news', itemId: trigger.newsAnchor.itemId, factId: '', evidenceRefId: '' } }
        : {}),
    ...(snapshot.changeValues === undefined ? {} : { change: { facts: [], values: snapshot.changeValues } })
  } as unknown as EvidenceSnapshot
  const contentContext: AnalysisValidateContext = {
    run: validationRun,
    snapshot: validationSnapshot,
    output,
    now: '',
    timeZone: 'UTC'
  }
  const hookChecks = runHookContentChecks({ checks: config.contentChecks, context: contentContext })
  for (const problem of hookChecks.problems) contentProblem(problem.rule, problem.detail)

  const probabilityDefect = policyProbabilityDefect(output.conclusion, snapshot as ProbabilityEvidence, config.probabilityCitation)
  if (probabilityDefect !== undefined) contentProblem(analysisValidationRules.policyProbabilityCitation, probabilityDefect)
  const proseDefect = untracedProsePercentageDefect(output as unknown as ProseBearingOutput, snapshot as ProbabilityEvidence, config.probabilityCitation)
  if (proseDefect !== undefined) contentProblem(analysisValidationRules.proseNumberCitation, proseDefect)
  if (!scenarioInvalidationsReferToSnapshot(output.scenarios, { facts: snapshot.facts as readonly Readonly<{ factId: string; observedAt?: string | null }>[] })) {
    contentProblem(analysisValidationRules.invalidationReference)
  }
  if (focus && missingTriggerFocus(output as unknown as TriggerFocusOutput, focus)) {
    contentProblem(analysisValidationRules.triggerFocus)
  }

  const firstProblem = contentProblems[0]
  if (firstProblem !== undefined) {
    return missingEvidence(firstProblem.rule, firstProblem.detail, firstProblem.repairHint)
  }
  return {
    ok: true,
    value: output as unknown as TValue,
    redactions,
    ...(hookChecks.notApplicable.length === 0 ? {} : { notApplicable: hookChecks.notApplicable as readonly AnalysisRuleNotApplicable[] }),
    ...(contentNotes.length === 0 ? {} : { contentNotes })
  }
}

export {
  analysisValidationRules,
  type AnalysisNewsAnchor,
  type AnalysisRuleNotApplicable
} from './rules'
