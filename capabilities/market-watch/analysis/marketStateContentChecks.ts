import type { AnalysisContentCheckResult, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { analysisValidationRules } from '@platform/ai/analysis-run'

import { divergenceDefectOf, type AnalysisDivergenceStance } from './analysisDivergenceConsistency'
import { marketStateTriggerLegVerdict } from './marketStateTriggerLeg'

type MarketStateContentOutput = Readonly<{
  divergences?: readonly AnalysisDivergenceStance[] | undefined
  transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  marketReaction: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
}>

/**
 * 市场状态输出的领域内容校验：背离一致性 + 触发腿引用（只报规则与细节，不判成败）。
 *
 * 独立成文件是为了让 `hooks` 槽位与 `marketStateBase.validateOutput` 共用同一份判据，
 * 不让校验器再抄第二份领域规则。
 */
export function marketStateContentChecks(input: AnalysisValidateContext): readonly AnalysisContentCheckResult[] {
  const output = input.output as MarketStateContentOutput
  const facts = input.snapshot.facts
  const results: AnalysisContentCheckResult[] = []
  const divergence = divergenceDefectOf(output.divergences, facts)
  if (divergence === 'unknown-pair') results.push(Object.freeze({ rule: analysisValidationRules.unknownReference }))
  if (divergence === 'contradiction') results.push(Object.freeze({ rule: analysisValidationRules.divergenceContradiction }))
  const legVerdict = marketStateTriggerLegVerdict(output, facts, {
    moduleId: input.run.moduleId ?? null,
    triggerKey: input.run.triggerKey
  })
  if (legVerdict.kind === 'missing') {
    results.push(Object.freeze({
      rule: analysisValidationRules.marketStateWithoutTriggerLeg,
      detail: `trigger-leg:${legVerdict.leg}`
    }))
  }
  if (legVerdict.kind === 'not-applicable') {
    results.push(Object.freeze({
      rule: analysisValidationRules.marketStateWithoutTriggerLeg,
      notApplicable: Object.freeze([legVerdict.note])
    }))
  }
  return Object.freeze(results)
}
