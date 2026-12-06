import {
  MARKET_ANALYSIS_ERROR_CODES,
  isMarketAnalysisFiniteNumber,
  type AnalysisDirectionHorizon,
  type AnalysisScenarioHorizon,
  type DirectionAdvice,
  type FactClaim,
  type Hypothesis,
  type ReactionClaim,
  type EvidenceClaim,
  type Catalyst,
  type Scenario,
  type AnalysisInvalidation,
  type AgentFact,
  type AnalysisConclusion,
  type SnapshotTrigger
} from '../../../contracts/marketAnalysisContracts'
import { isMarketReactionFact, marketAnalysisValidationPolicy } from './analysisConstants'
import { analysisValidationRules, type AnalysisValidationRule } from './analysisValidationRules'
export { analysisValidationRules, type AnalysisValidationRule } from './analysisValidationRules'
import { containsUnsafeOutput, formatUnsafeOutputRedaction, isPlainRecord, redactUnsafeOutput, utf8Length, type AnalysisOutputRedaction } from './analysisOutputRedaction'
export { formatUnsafeOutputRedaction } from './analysisOutputRedaction'
export type { AnalysisOutputRedaction } from './analysisOutputRedaction'
import { missingTriggerFocus, type TriggerFocus } from './analysisTriggerFocus'
import { marketStateTriggerLegVerdict } from './marketStateTriggerLeg'
import { newsSentimentTriggerFactVerdict } from './newsSentimentTriggerFactValidation'
import { macroReleaseTriggerFactsVerdict } from './macroReleaseTriggerFacts'
import type { ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import { catalystsReferToKnownCalendarEvents, hasKnownReferences } from './analysisReferenceRules'
import { readerVisibleTextDefect } from './analysisReaderVisibleText'
import { marketAnalysisConclusionFields, marketAnalysisSectionFields } from '../../../contracts/analysisOutputSectionFields'
import {
  hasExactKeys, isBoundedCollection, isBoundedText, isBoundedTextCollection, isEvidenceClaims,
  isFactClaims, isHypotheses, isNonEmptyStringCollection, isReactionClaims
} from './analysisOutputClaimShapes'

import { policyProbabilityDefect, untracedProsePercentageDefect, type AnalysisProbabilityDefect } from './analysisProbabilityCitation'
import { buildAnalysisReferenceMap, resolveAnalysisReferences } from './analysisReferenceHandles'
import { sessionPlanDefect } from './analysisSessionPlanRule'
import {
  divergenceDefectOf,
  isAnalysisDivergenceBlock,
  type AnalysisDivergenceStance
} from './analysisDivergenceConsistency'

export type FrozenAnalysisEvidence = Readonly<{
  facts: readonly Pick<AgentFact, 'factId' | 'evidenceRefId' | 'metric' | 'domain' | 'subject' | 'comparability' | 'freshness' | 'value' | 'observedAt'>[]
  evidenceRefs: readonly Pick<EvidenceClaim, 'evidenceRefId'>[]
  /**
   * 变更摘要里**印给模型看过**的百分数（第二个集合，架构师 2026-11-11）。
   *
   * 只供「正文里的数字有没有出处」这条规则读：背离配对、触发器焦点、`hasKnownReferences` 都看不到它。
   * 不并进 `facts`——合成事实会多出不存在的 factId，并让同一个 metric 前后出现两条。
   */
  changeValues?: readonly number[]
  /** 触发指针（R37）：只有舆情触发的运行才有；新闻解读的必答校验读它。 */
  trigger?: SnapshotTrigger
}>

/** 背离立场块的形状与判定在 `analysisDivergenceConsistency`（体积门禁要求抽离）；类型从这里照旧导出。 */
export type { AnalysisDivergenceStance }

export type ValidatedAnalysisModelOutput = Readonly<{
  conclusion: AnalysisConclusion
  knownFacts: readonly FactClaim[]
  transmissionHypotheses: readonly Hypothesis[]
  marketReaction: readonly ReactionClaim[]
  supportingEvidence: readonly EvidenceClaim[]
  counterEvidence: readonly EvidenceClaim[]
  scenarios: readonly Scenario[]
  directions: readonly DirectionAdvice[]
  nextCatalysts: readonly Catalyst[]
  dataCaveats: readonly string[]
  evidenceRefs: readonly string[]
  /** 可选的背离立场；不写就是"没有意见"，不参与任何判定。 */
  divergences?: readonly AnalysisDivergenceStance[]
  /**
   * 定时盘口这一档必须有：两段动作（避免做什么／建议做什么）。结构化字段，不靠句子猜。
   * 其他档可以不写；写了就要合规。
   */
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}>


/**
 * A shape rejection names the part of the contract the model missed.
 *
 * The five behaviours above are rules about meaning; a section or a missing top-level key is a
 * formatting defect. Both used to arrive as the same coarse `analysis-invalid-output-schema`
 * with no detail, so a rejected run could not be told from any other — the run row now keeps
 * `shape:<section>` or `shape:top-level:<missing/extra keys>` for the next investigation.
 */
export type AnalysisShapeDefect = `shape:${string}`


/**
 * 这次运行自己的触发来源：运行行上的两个事实（R44）。
 *
 * 校验按它分档——市场状态档要用规则名取腿；**不反查账本**，也不解析别的字段。
 * `moduleId` 缺席／null 时不属于任何模块档，按不适用处理（老运行）。
 */
export type AnalysisValidationTrigger = Readonly<{
  moduleId?: ModuleSignalModuleId | null
  triggerKey: string
  /** 舆情档：这次运行是哪一条新闻引起的（编排器从账本取；`absent` 也带具名原因）。 */
  newsAnchor?: AnalysisNewsAnchor
  /** 宏观发布档：这次运行分析的是哪一场发布（运行行的 `trigger_event_key`，三态原样）。 */
  triggerEventKey?: string | null
  /**
   * 这次是否由**同一轮**产出两段动作。盘口走两轮时第一轮不带 sessionPlan（第二轮专门补），
   * 由编排器合并后再判；单轮路径（或第二轮没跑起来）才在这里要求。
   */
  requireSessionPlan?: boolean
}>

/** 一条规则这次判不了（不适用），但**要说出来**：具名原因随校验结果返回、由调用方记录。 */
import type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from './analysisValidationRules'
export type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from './analysisValidationRules'

export type AnalysisOutputValidationResult =
  | Readonly<{ ok: true; value: ValidatedAnalysisModelOutput; redactions: readonly AnalysisOutputRedaction[]; notApplicable?: readonly AnalysisRuleNotApplicable[] }>
  | Readonly<{ ok: false; errorCode: typeof MARKET_ANALYSIS_ERROR_CODES.invalidJson | typeof MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema | typeof MARKET_ANALYSIS_ERROR_CODES.missingEvidence | typeof MARKET_ANALYSIS_ERROR_CODES.unsafeOutput; rule?: AnalysisValidationRule | AnalysisShapeDefect; detail?: AnalysisProbabilityDefect | string
    /** 给修复环的**具体**提示：哪一条、应引什么、实引什么（只有能点名时才给）。 */
    repairHint?: string }>

function missingEvidence(rule: AnalysisValidationRule, detail?: AnalysisProbabilityDefect | string, repairHint?: string): AnalysisOutputValidationResult {
  return { ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule, ...(detail ? { detail } : {}), ...(repairHint === undefined ? {} : { repairHint }) }
}

/**
 * 点出**具体哪一条** fact 借了别人的证据：修复环拿它去教模型，读者拿它去理解为什么没发布。
 * 只给句柄与短句（不写长 id）：后者读者看不懂，模型也不需要。
 */
function factEvidenceMismatchHint(
  output: ValidatedAnalysisModelOutput,
  snapshot: Readonly<{ facts: readonly Readonly<{ factId: string; evidenceRefId?: string | null }>[] }>,
  handles: Readonly<{ fact: ReadonlyMap<string, string>; evidence: ReadonlyMap<string, string> }>
): string | undefined {
  const factById = new Map(snapshot.facts.map(fact => [fact.factId, fact]))
  const evidenceRef = (id: string): string => handles.evidence.get(id) ?? id
  for (const claim of output.knownFacts) {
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

/**
 * 模型输出里**允许出现、并会被持久化**的顶层键（`divergences` 可选，其余必须）。
 *
 * 导出是因为读取端的白名单必须与它逐字对齐：渲染层少认一个键，整条详情就变「暂不可用」
 * （2026-11-08 的事故就是 `divergences` 不在读取端白名单里）。守卫用例直接读这一个常量，
 * 不在测试里手抄第二份。
 */
export const analysisOutputTopLevelKeys = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const outputKeys = analysisOutputTopLevelKeys

/**
 * 这些键必须出现；`divergences` **可选**——沉默不算相反，逼着模型表态等于逼它点头
 * （`04-ai-analysis-inclusion.md` 的政策句）。
 */
const requiredOutputKeys = outputKeys.filter((key) => key !== 'divergences' && key !== 'sessionPlan')

/**
 * One predicate per top-level section, checked in contract order.
 *
 * The first failing section is what the run row records; without it every formatting defect was
 * the same code and a rejected run could not be investigated from its record.
 */
const outputSections: readonly (readonly [string, (value: unknown) => boolean])[] = [
  ['conclusion', isConclusion],
  ['knownFacts', isFactClaims],
  ['transmissionHypotheses', isHypotheses],
  ['marketReaction', isReactionClaims],
  ['supportingEvidence', isEvidenceClaims(marketAnalysisSectionFields.supportingEvidence)],
  ['counterEvidence', isEvidenceClaims(marketAnalysisSectionFields.counterEvidence)],
  ['scenarios', isScenarios],
  ['directions', isDirections],
  ['nextCatalysts', isCatalysts],
  ['dataCaveats', isBoundedTextCollection],
  ['evidenceRefs', isNonEmptyStringCollection]
]

/**
 * The conclusion as data: a language-neutral direction key plus prose fields. No markers, no
 * section labels, nothing to parse — which is why adding another reader language costs nothing here.
 */
function isConclusion(value: unknown): value is AnalysisConclusion {
  if (!isPlainRecord(value)) return false
  // 写入侧只认「现在必须写的那些键」（`marketAnalysisConclusionFields.writtenKeys`）。
  // `newsImpact` 是**只读历史键**（R37 加、R39 C 从市场线移除）：旧摘要渲染端照旧认，但模型在
  // 新输出里写它就是自造字段，这一组里没有它，所以这里必须拒。
  if (!hasExactKeys(value, marketAnalysisConclusionFields.writtenKeys)) return false
  return isDirectionKey(value.direction)
    && isBoundedText(value.summary)
    && isBoundedText(value.change)
    && isBoundedText(value.causalChain)
    && isBoundedTextCollection(value.conditions)
    && (value.macro === null || isBoundedText(value.macro))
    && (value.evidenceStrength === null || isBoundedText(value.evidenceStrength))
    && isBoundedTextCollection(value.dataGaps)
}

function isDirectionKey(value: unknown): value is AnalysisConclusion['direction'] {
  return typeof value === 'string'
    && (marketAnalysisValidationPolicy.analysisDirectionKeys as readonly string[]).includes(value)
}

/**
 * Which of the eleven top-level keys the model got wrong, named so the run row can say it.
 *
 * `hasExactKeys` answers only true/false; a rejected run therefore carried no fact about what was
 * missing. The name is bounded to the contract's own keys, never to model text.
 */
function topLevelShapeDefect(value: unknown): AnalysisShapeDefect | undefined {
  if (!isPlainRecord(value)) return 'shape:not-an-object'
  const present = Object.keys(value)
  const missing = requiredOutputKeys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key))
  const extra = present.filter((key) => !(outputKeys as readonly string[]).includes(key))
  // `divergences` 可缺省；其余十一个必须齐，且不许有多余键。
  if (missing.length === 0 && extra.length === 0 && present.length <= outputKeys.length) return undefined
  const details = [
    ...missing.map((key) => `missing-${key}`),
    ...extra.slice(0, 5).map((key) => `extra-${key}`)
  ]
  return `shape:top-level:${details.join(',') || 'unknown'}`
}

/**
 * `newsTriggerRules`：触发型必答块是否参与校验（R39 §2「校验按线取」）。
 *
 * 市场线传 `false`——它不看触发指针，也不该被「没回答那条新闻」拒收；新闻线传 `true`
 * （默认值，保持既有调用方行为）。`missingTriggerFocus` 不在此列：它是「回答了 change 吗」，
 * 市场线仍然要过。
 */
export function validateAnalysisModelOutput(input: string, snapshot: FrozenAnalysisEvidence, focus?: TriggerFocus, trigger?: AnalysisValidationTrigger): AnalysisOutputValidationResult {
  if (utf8Length(input) > marketAnalysisValidationPolicy.maximumOutputBytes) return invalidSchema('shape:too-large')

  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return { ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidJson }
  }
  const topLevelDefect = topLevelShapeDefect(value)
  if (topLevelDefect) return invalidSchema(topLevelDefect)
  // A prohibited pattern is removed in place and recorded rather than failing the
  // whole run. Rejecting everything made a usable conclusion disappear because the
  // model cited a URL, and it left no record of what triggered the rule.
  const { value: safeValue, redactions } = redactUnsafeOutput(value)
  value = safeValue

  // `hasExactKeys` already established the shape, so the record fields are safe to read.
  const record = value as Record<string, unknown>
  const sessionPlan = sessionPlanDefect(record, trigger?.requireSessionPlan === true ? trigger.triggerKey : undefined)
  if (sessionPlan !== undefined) return invalidSchema(sessionPlan)
  const broken = outputSections.find(([key, valid]) => !valid(record[key]))
  if (broken) return invalidSchema(`shape:${broken[0]}`)
  if (record.divergences !== undefined && !isAnalysisDivergenceBlock(record.divergences, marketAnalysisValidationPolicy.maximumCollectionItems)) return invalidSchema('shape:divergences')

  const factIds = new Set(snapshot.facts.map((fact) => fact.factId))
  const evidenceRefIds = new Set(snapshot.evidenceRefs.map((evidence) => evidence.evidenceRefId))
  // The model quotes short handles (`f12`, `e7`) instead of transcribing the stored encodings; the
  // real ids are put back before any reference rule runs, so what is validated and published is
  // exactly what the snapshot holds.
  const referenceMap = buildAnalysisReferenceMap(snapshot)
  const output = resolveAnalysisReferences(record as unknown as ValidatedAnalysisModelOutput, referenceMap)
  // Every horizon must be answered for: a conclusion that speaks for one day and stays silent
  // about the month is not the answer the reader asked for, and the rule names itself so a
  // rejection is diagnosable.
  // 读者可见正文里的三类机器写法（HTML 标签 / 原始时刻 / 内部原因码）：它们不是「写得不好」，
  // 而是模型在替界面排版、替读者翻译。判据只看形状，见 `analysisReaderVisibleText`。
  const visibleDefect = readerVisibleTextDefect(output)
  if (visibleDefect !== undefined) {
    const rule = visibleDefect.kind === 'markup'
      ? analysisValidationRules.markupInBody
      : visibleDefect.kind === 'raw-instant'
        ? analysisValidationRules.rawInstantInBody
        : analysisValidationRules.internalCodeInBody
    // `failure_detail_code` 是读者要看的那一句的来源，**不许写裸值**（2026-12-06：一个 ISO 时刻
    // 被当成失败原因显示在界面上）。规则码本身就有句子，落它。
    return missingEvidence(rule)
  }
  if (!hasCompleteDirectionHorizons(output.directions)) return invalidSchema(analysisValidationRules.directionHorizonsIncomplete)
  // 操作方向必须是可执行的三档：给了「暂不判断」等于没给方向。
  if (!output.directions.every(entry => (marketAnalysisValidationPolicy.directionAdviceKeys as readonly string[]).includes(entry.direction))) {
    return invalidSchema(analysisValidationRules.directionNotAllowed)
  }
  // The directions are checked first and by name: "the month's direction cites evidence this
  // snapshot does not hold" is a different defect from "some claim cites an unknown reference", and
  // the shared code alone could not tell them apart.
  if (!output.directions.flatMap(entry => entry.evidenceRefIds).every(reference => evidenceRefIds.has(reference))) {
    return missingEvidence(analysisValidationRules.directionEvidenceMismatch)
  }
  if (!hasKnownReferences(output, factIds, evidenceRefIds)) return missingEvidence(analysisValidationRules.unknownReference)
  // 催化剂说它指向日历上的哪一场：写了键就必须是快照里真的那一场，否则这句不发布。
  if (!catalystsReferToKnownCalendarEvents(output.nextCatalysts, snapshot.facts)) {
    return missingEvidence(analysisValidationRules.calendarEventKey)
  }
  const evidenceByFact = new Map(snapshot.facts.map(fact => [fact.factId, fact.evidenceRefId]))
  const matchesFacts = (ids: readonly string[], refs: readonly string[]): boolean => {
    const expected = ids.map(id => evidenceByFact.get(id))
    return expected.every(ref => !!ref && refs.includes(ref)) && refs.every(ref => expected.includes(ref))
  }
  if (!output.knownFacts.every(claim => matchesFacts([claim.factId], claim.evidenceRefIds)) ||
    !output.marketReaction.every(claim => matchesFacts(claim.factIds, claim.evidenceRefIds))) {
    return missingEvidence(analysisValidationRules.factEvidenceMismatch, undefined,
      factEvidenceMismatchHint(output, snapshot, { fact: referenceMap.factHandleById, evidence: referenceMap.evidenceHandleById }))
  }
  const reactionFactIds = new Set(snapshot.facts.filter(isMarketReactionFact).map(fact => fact.factId))
  if (!output.marketReaction.every(claim => claim.factIds.every(id => reactionFactIds.has(id)))) return missingEvidence(analysisValidationRules.ineligibleMarketReaction)
  // 重点舆情是本次分析必须权衡的输入：至少一条实质性论证要引用它，否则「带上了」只是 prompt 里的
  // 一句话。只认论证区（事实、支撑/反向证据、方向、催化剂、传导假设），不认顶层 evidenceRefs 清单。
  const sentimentRefs = new Set(snapshot.facts.filter(fact => fact.metric === 'news-sentiment' && fact.evidenceRefId).map(fact => fact.evidenceRefId!))
  // 论证区引用（事实、传导、支撑/反向、方向、催化剂）：不是顶层 evidenceRefs 清单——那份是登记。
  const citedEvidence = new Set([
    ...output.knownFacts.flatMap(claim => claim.evidenceRefIds),
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  if (sentimentRefs.size > 0 && ![...sentimentRefs].some(ref => citedEvidence.has(ref))) {
    return missingEvidence(analysisValidationRules.sentimentNotWeighed)
  }
  // 背离立场（`02` 系统设计 §背离一致性）：只判**说出来的**那些对——不写就是没意见。
  // 与证据相反即拒；pairId 认不出来是引用缺陷（不许就地编一对）。
  const divergenceDefect = divergenceDefectOf(output.divergences, snapshot.facts)
  if (divergenceDefect === 'unknown-pair') return missingEvidence(analysisValidationRules.unknownReference)
  if (divergenceDefect === 'contradiction') return missingEvidence(analysisValidationRules.divergenceContradiction)
  const probabilityDefect = policyProbabilityDefect(output.conclusion, snapshot)
  if (probabilityDefect) return missingEvidence(analysisValidationRules.policyProbabilityCitation, probabilityDefect)
  // 同一条判据扩到**所有会印数字的段落**：只验 conclusion 时，情景与方向理由里的编造数没人管。
  const proseNumberDefect = untracedProsePercentageDefect(output, snapshot)
  if (proseNumberDefect) return missingEvidence(analysisValidationRules.proseNumberCitation, proseNumberDefect)
  // 失效条件只许引用快照里真的有的东西：一条事实 id，或事实/快照上的一个时刻。
  if (!scenarioInvalidationsReferToSnapshot(output.scenarios, snapshot)) {
    return missingEvidence(analysisValidationRules.invalidationReference)
  }
  // 宏观发布档：语义（引用那场发布）+ 覆盖（三条读数进输出），同一个码（R44）。
  const macroVerdict = macroReleaseTriggerFactsVerdict(output, snapshot.facts, trigger)
  if (macroVerdict.kind === 'missing') {
    return missingEvidence(analysisValidationRules.macroReleaseMissingField, macroVerdict.detail)
  }
  // 舆情档：输出必须引用触发那条新闻的事实（R44）。锚点由编排器从账本取出，判据只读引用。
  const newsVerdict = newsSentimentTriggerFactVerdict(output, snapshot.facts, trigger)
  if (newsVerdict.kind === 'missing') {
    return missingEvidence(analysisValidationRules.newsSentimentTriggerFact, `news-item:${newsVerdict.itemId}`)
  }
  // 市场状态档：输出必须引用触发那条腿的读数（R44）。腿从运行行的规则名取，判据只读引用。
  const legVerdict = marketStateTriggerLegVerdict(output, snapshot.facts, trigger)
  if (legVerdict.kind === 'missing') {
    return missingEvidence(analysisValidationRules.marketStateWithoutTriggerLeg, `trigger-leg:${legVerdict.leg}`)
  }
  const notApplicable = [
    ...(macroVerdict.kind === 'not-applicable' ? [macroVerdict.note] : []),
    ...(newsVerdict.kind === 'not-applicable' ? [newsVerdict.note] : []),
    ...(legVerdict.kind === 'not-applicable' ? [legVerdict.note] : [])
  ]
  // Only when the caller could resolve a trigger source; a snapshot with no change record never
  // ran this rule and must not be judged by it.
  if (focus && missingTriggerFocus(output, focus)) return missingEvidence(analysisValidationRules.triggerFocus)

  return { ok: true, value: output, redactions, ...(notApplicable.length === 0 ? {} : { notApplicable }) }
}

export function formatMarketAnalysisAcceptanceMarker(details: Readonly<{
  valid: number
  rejectedUnsafe: number
  rejectedMissingEvidence: number
}>): string {
  return JSON.stringify({
    marker: 'MI_ANALYSIS_ACCEPTANCE',
    package: 'MI-A01',
    event: 'output-validator',
    status: 'pass',
    details
  })
}

/** A shape rejection, optionally naming the rule so the run's failure detail is diagnosable. */
function invalidSchema(rule?: AnalysisValidationRule | AnalysisShapeDefect): AnalysisOutputValidationResult {
  return { ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, ...(rule ? { rule } : {}) }
}

function isScenarios(value: unknown): value is Scenario[] {
  const fields = marketAnalysisSectionFields.scenarios
  return isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    (item.asset === 'BTC' || item.asset === 'ETH') &&
    isScenarioHorizon(item.horizon) &&
    isBoundedText(item.baseCase) &&
    isBoundedTextCollection(item.conditions) && item.conditions.length > 0 &&
    isInvalidation(item.invalidation) && item.status === marketAnalysisValidationPolicy.modelPredictionStatus)
}

/**
 * 失效条件的新结构：引用一条快照事实（factId + 方向）或快照里的一个时刻（at）。
 *
 * 句子（statement）必须有，但**不参与校验**；旧记录里的字符串在这一层不认——那是存储兼容，
 * 新生成的输出必须给结构，否则「跌破支撑」这种快照里没有的价位就又会进来。
 */
function isInvalidation(value: unknown): value is AnalysisInvalidation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.kind === 'fact') {
    return hasExactKeys(record, ['kind', 'factId', 'relation', 'statement']) &&
      isBoundedText(record.factId) && (record.relation === 'below' || record.relation === 'above') && isBoundedText(record.statement)
  }
  if (record.kind === 'instant') {
    return hasExactKeys(record, ['kind', 'at', 'statement']) && isCanonicalInstant(record.at) && isBoundedText(record.statement)
  }
  return false
}

/**
 * 失效条件只能引用**快照里真的有**的东西：一条事实 id，或事实/快照上的一个时刻。
 * 只比数据，不读句子。
 */
function scenarioInvalidationsReferToSnapshot(scenarios: readonly Scenario[], snapshot: FrozenAnalysisEvidence): boolean {
  const factIds = new Set(snapshot.facts.map(fact => fact.factId))
  const instants = new Set<string>()
  for (const fact of snapshot.facts) {
    if (typeof fact.observedAt === 'string') instants.add(fact.observedAt)
  }
  return scenarios.every(scenario => {
    const invalidation = scenario.invalidation
    if (typeof invalidation === 'string') return false
    return invalidation.kind === 'fact' ? factIds.has(invalidation.factId) : instants.has(invalidation.at)
  })
}

/** 严格 ISO 时刻（UTC、毫秒）：与快照里存的形状一致，写错一位就是没出处。 */
function isCanonicalInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
}

/**
 * One entry per horizon, in the five terms the panel already colours, with a rationale and the
 * evidence it rests on. Shape only: the horizon set is checked separately so a missing horizon gets
 * its own failure detail instead of a generic schema rejection.
 */
function isDirections(value: unknown): value is DirectionAdvice[] {
  const fields = marketAnalysisSectionFields.directions
  return isBoundedCollection(value) && value.every((item) => hasExactKeys(item, fields.required, fields.optional) &&
    isDirectionHorizon(item.horizon) &&
    isDirectionKey(item.direction) &&
    isBoundedText(item.rationale) &&
    typeof item.confidence === 'string' && (marketAnalysisValidationPolicy.directionConfidences as readonly string[]).includes(item.confidence) &&
    // 每一段都必须引用证据：这条 shape 比「至少一段非空」更强，不另立死码（R44 收口）。
    isNonEmptyStringCollection(item.evidenceRefIds))
}

function hasCompleteDirectionHorizons(directions: readonly DirectionAdvice[]): boolean {
  const horizons = directions.map(entry => entry.horizon)
  return horizons.length === marketAnalysisValidationPolicy.directionHorizons.length &&
    new Set(horizons).size === horizons.length &&
    marketAnalysisValidationPolicy.directionHorizons.every(horizon => horizons.includes(horizon))
}

function isCatalysts(value: unknown): value is Catalyst[] {
  return isBoundedCollection(value) && value.every((item) => isCatalyst(item))
}

/**
 * `calendarEventKey` 可选；写了就必须是一个非空的有界字符串（是否指向真的那一场由规则判）。
 *
 * 键表读 `marketAnalysisSectionFields`：渲染侧读的是同一份，写入侧多给一个键而读取端没跟上，
 * 整份摘要就会变成「读取失败」（2026-11-30 真库那次）。
 */
function isCatalyst(item: unknown): item is Catalyst {
  if (!isPlainRecord(item)) return false
  const fields = marketAnalysisSectionFields.nextCatalysts
  if (!hasExactKeys(item, fields.required, fields.optional)) return false
  return isBoundedText(item.statement) && isNonEmptyStringCollection(item.evidenceRefIds) &&
    (item.calendarEventKey === undefined || isBoundedText(item.calendarEventKey))
}

/**
 * A policy probability quoted in the conclusion must be checkable against the frozen snapshot.
 *
 * The rule is intentionally narrow: only the probability metric is policed, because the other
 * policy facts (a range, a vote, a SEP path) are protected by the prompt and by their own display
 * rules. Every percentage in the conclusion that equals a frozen probability must be accompanied by
 * that fact's `observedAt` at minute precision; a percentage next to 「概率」 or 「定价」 that no
 * policy fact carries is rejected as an invented number.
 */
function isDirectionHorizon(value: unknown): value is AnalysisDirectionHorizon {
  return typeof value === 'string' && (marketAnalysisValidationPolicy.directionHorizons as readonly string[]).includes(value)
}

function isScenarioHorizon(value: unknown): value is AnalysisScenarioHorizon {
  return typeof value === 'string' && (marketAnalysisValidationPolicy.scenarioHorizons as readonly string[]).includes(value)
}


