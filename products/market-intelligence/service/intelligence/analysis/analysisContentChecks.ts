import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'
import { policyProbabilityDefect, untracedProsePercentageDefect } from './analysisProbabilityCitation'
import { macroReleaseTriggerFactsVerdict } from '@capabilities/event-watch'
import { marketStateTriggerLegVerdict } from '@capabilities/market-watch'
import { newsSentimentTriggerFactVerdict } from '@capabilities/intelligence'
import type { AnalysisRuleNotApplicable } from '@platform/ai/analysis-run/validation/rules'
import type { AnalysisValidationTrigger } from './analysisOutputValidator'
import { divergenceDefectOf } from '@capabilities/market-watch'
import { missingTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import type { FrozenAnalysisEvidence, ValidatedAnalysisModelOutput } from './analysisOutputValidator'
import type { TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'

/**
 * 内容类判据的**检查表**（2026-12-09 起它们只产生「问题」与「注记」，永不判失败）。
 *
 * 从 `analysisOutputValidator` 拆出来，两个理由：
 * 1. 那个文件顶在体积基线上，而这一段是**一块完整概念**：读模型写的内容、判断它有没有把该说的
 *    说到（重点舆情有没有权衡、背离有没有自相矛盾、数字有没有出处、触发那条发布/新闻/腿有没有被
 *    引用……）；
 * 2. 这一族判据的归宿与形状判据不同（前者问一次再照发，后者可以判失败），放在一处才好一起审。
 *
 * 判定顺序就是这里的书写顺序：调用方按顺序记录，第一条即为「要问模型的那一问」。
 */
/**
 * 失效条件只能引用**快照里真的有**的东西：一条事实 id，或事实/快照上的一个时刻。只比数据，不读句子。
 */
function scenarioInvalidationsReferToSnapshot(
  scenarios: ValidatedAnalysisModelOutput['scenarios'],
  snapshot: FrozenAnalysisEvidence
): boolean {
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

export function collectContentProblems(input: Readonly<{
  output: ValidatedAnalysisModelOutput
  snapshot: FrozenAnalysisEvidence
  trigger?: AnalysisValidationTrigger
  focus?: TriggerFocus
  /** 记一条内容问题（第一次跑记问题、问过之后记注记，由调用方决定）。 */
  report: (rule: (typeof analysisValidationRules)[keyof typeof analysisValidationRules], detail?: string) => void
}>): Readonly<{ notApplicable: readonly AnalysisRuleNotApplicable[] }> {
  const { output, snapshot, trigger, focus, report } = input

  // 重点舆情是本次分析必须权衡的输入：至少一条实质性论证要引用它，否则「带上了」只是 prompt 里的
  // 一句话。只认论证区（事实、支撑/反向证据、方向、催化剂、传导假设），不认顶层 evidenceRefs 清单。
  const sentimentRefs = new Set(snapshot.facts.filter(fact => fact.metric === 'news-sentiment' && fact.evidenceRefId).map(fact => fact.evidenceRefId!))
  const citedEvidence = new Set([
    ...output.knownFacts.flatMap(claim => claim.evidenceRefIds),
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  if (sentimentRefs.size > 0 && ![...sentimentRefs].some(ref => citedEvidence.has(ref))) {
    report(analysisValidationRules.sentimentNotWeighed)
  }
  // 背离立场（`02` 系统设计 §背离一致性）：只判**说出来的**那些对——不写就是没意见。
  // 与证据相反即提出来问；pairId 认不出来是引用缺陷（不许就地编一对）。
  const divergenceDefect = divergenceDefectOf(output.divergences, snapshot.facts)
  if (divergenceDefect === 'unknown-pair') report(analysisValidationRules.unknownReference)
  if (divergenceDefect === 'contradiction') report(analysisValidationRules.divergenceContradiction)
  const probabilityDefect = policyProbabilityDefect(output.conclusion, snapshot)
  if (probabilityDefect !== undefined) report(analysisValidationRules.policyProbabilityCitation, probabilityDefect)
  // 同一条判据扩到**所有会印数字的段落**：只验 conclusion 时，情景与方向理由里的编造数没人管。
  const proseNumberDefect = untracedProsePercentageDefect(output, snapshot)
  if (proseNumberDefect !== undefined) report(analysisValidationRules.proseNumberCitation, proseNumberDefect)
  // 失效条件只许引用快照里真的有的东西：一条事实 id，或事实/快照上的一个时刻。
  if (!scenarioInvalidationsReferToSnapshot(output.scenarios, snapshot)) report(analysisValidationRules.invalidationReference)

  // 三档触发锚点：宏观发布（引用那场发布 + 三条读数进输出）、舆情（引用那条新闻）、市场状态（引用那条腿）。
  const macroVerdict = macroReleaseTriggerFactsVerdict(output, snapshot.facts, trigger)
  if (macroVerdict.kind === 'missing') {
    // 「没把这场发布讲全」（含快照里找不到这场发布）只是**问题**：先问一次，问过照发并标注。
    report(analysisValidationRules.macroReleaseMissingField, macroVerdict.detail)
  }
  const newsVerdict = newsSentimentTriggerFactVerdict(output, snapshot.facts, trigger)
  if (newsVerdict.kind === 'missing') report(analysisValidationRules.newsSentimentTriggerFact, `news-item:${newsVerdict.itemId}`)
  const legVerdict = marketStateTriggerLegVerdict(output, snapshot.facts, trigger)
  if (legVerdict.kind === 'missing') report(analysisValidationRules.marketStateWithoutTriggerLeg, `trigger-leg:${legVerdict.leg}`)

  // 触发焦点：回答了触发它的那条变化没有。只看有没有回到那条变化，不读句子怎么写。
  if (focus && missingTriggerFocus(output, focus)) report(analysisValidationRules.triggerFocus)

  // 「不适用」也要留痕：读不到腿、没有预期这类是「没判」，不是「判过了」。
  return Object.freeze({
    notApplicable: Object.freeze([
      ...(macroVerdict.kind === 'not-applicable' ? [macroVerdict.note] : []),
      ...(newsVerdict.kind === 'not-applicable' ? [newsVerdict.note] : []),
      ...(legVerdict.kind === 'not-applicable' ? [legVerdict.note] : [])
    ])
  })
}
