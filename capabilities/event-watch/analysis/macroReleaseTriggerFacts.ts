import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '@capabilities/briefing/browser'

/**
 * 宏观发布档的规则名与「不适用」形状。规则表（原产品 `analysisValidationRules`）上移平台前，
 * 本包先按同一字符串声明；上移后改从平台入口引用（消费者只比对字符串值）。
 */
export const macroReleaseMissingFieldRule = 'analysis-macro-release-missing-field' as const
export type MacroReleaseRuleNotApplicable = Readonly<{ rule: string; reasonCode: string }>

/**
 * 宏观发布档的触发判据（R44）：**语义 + 覆盖，同一个码**。
 *
 * - 语义：论证区必须引用这场发布的证据引用，也就是「这次结论确实回到了那场发布」。
 * - 覆盖：这场发布的三条读数（实际 / 预期 / 前值）的 `factId` 必须出现在输出里**任何一个接收
 *   `factId` 的位置**（`knownFacts` 或 `marketReaction.factIds`）。
 *
 * 为什么覆盖要借 `factId` 的位置：今天的投影给一场事件的**所有事实共用一个 `evidenceRefId`**
 * （`macro-calendar:<sourceId>:<eventKey>`），证据引用的粒度到不了「哪一条读数」——引用一次就等于
 * 覆盖三条。所以覆盖判据只能看事实句柄出现的位置。这不是「登记区算回答」（那条原则没改），
 * 是覆盖面的形状判据：规则说的是「这三条读数必须进到输出里」。
 * **待证据引用按 metric 细分后，这一半可以收紧到事实级引用，不再借 `factId` 的位置。**
 *
 * 三种结论都有名字：通过；缺（detail 点名缺哪条 / 或没引用这场发布）；不适用（没有预期 /
 * 快照里压根没有这场发布的事实——缺少与「输出没写」是两件事）。
 */
export type MacroReleaseTriggerFactsVerdict =
  | Readonly<{ kind: 'cited' }>
  | Readonly<{ kind: 'missing'; detail: string }>
  | Readonly<{ kind: 'not-applicable'; note: MacroReleaseRuleNotApplicable }>

/** 三条读数各自的 metric 名。实际/预期可能是读者填的那一档（`reader-entered-*`），两份都要认。 */
const metricFamilies: readonly Readonly<{ family: 'actual' | 'consensus' | 'previous'; metrics: readonly string[] }>[] = [
  { family: 'actual', metrics: [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual] },
  { family: 'consensus', metrics: [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus] },
  { family: 'previous', metrics: [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.previous] }
]

export function macroReleaseTriggerFactsVerdict(
  output: Readonly<{
    knownFacts: readonly Readonly<{ factId: string }>[]
    marketReaction: readonly Readonly<{ factIds: readonly string[]; evidenceRefIds: readonly string[] }>[]
    transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  }>,
  facts: readonly Readonly<{ factId: string; metric: string; evidenceRefId: string | null }>[],
  trigger: Readonly<{ moduleId?: string | null; triggerKey: string; triggerEventKey?: string | null }> | undefined
): MacroReleaseTriggerFactsVerdict {
  // 别的线不受这条规则约束；老运行（没有事件键）也不判——「不知道是哪场发布」不是模型的问题。
  if (!trigger || trigger.moduleId !== 'macro-calendar') return { kind: 'cited' }
  const eventKey = trigger.triggerEventKey
  if (eventKey === undefined || eventKey === null || eventKey.trim().length === 0) return { kind: 'cited' }
  const rule = macroReleaseMissingFieldRule
  const eventFacts = facts.filter(fact => eventKeyOfEvidenceRef(fact.evidenceRefId) === eventKey)
  if (eventFacts.length === 0) return { kind: 'not-applicable', note: { rule, reasonCode: 'macro-release-event-facts-absent' } }

  const families = metricFamilies.map(entry => ({
    family: entry.family,
    facts: eventFacts.filter(fact => entry.metrics.includes(fact.metric))
  }))
  // 没有预期：投影不出 `consensus` 事实、改挂 caveat——记不适用、写明，不拒。
  if ((families.find(entry => entry.family === 'consensus')?.facts.length ?? 0) === 0) {
    return { kind: 'not-applicable', note: { rule, reasonCode: 'macro-release-consensus-absent' } }
  }
  // 实际或前值本就缺失：快照没带全，不能拿「输出没写」当模型的问题。
  const incomplete = families.filter(entry => entry.family !== 'consensus' && entry.facts.length === 0).map(entry => entry.family)
  if (incomplete.length > 0) {
    return { kind: 'not-applicable', note: { rule, reasonCode: `macro-release-readings-incomplete:${incomplete.join(',')}` } }
  }

  const eventRefs = new Set(eventFacts.flatMap(fact => fact.evidenceRefId === null ? [] : [fact.evidenceRefId]))
  const citedRefs = new Set<string>([
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.marketReaction.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  if (![...eventRefs].some(ref => citedRefs.has(ref))) return { kind: 'missing', detail: `release-event:${eventKey}` }

  // 覆盖：三条读数的事实句柄必须出现在任何一个接收 factId 的位置。
  const factPositions = new Set<string>([
    ...output.knownFacts.map(claim => claim.factId),
    ...output.marketReaction.flatMap(claim => claim.factIds)
  ])
  const missing = families
    .filter(entry => !entry.facts.some(fact => factPositions.has(fact.factId)))
    .map(entry => entry.family)
  if (missing.length > 0) return { kind: 'missing', detail: `missing:${missing.join(',')}` }
  return { kind: 'cited' }
}
