import type { AnalysisContentCheckResult, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'
import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'

import {
  macroReleaseMissingFieldRule,
  macroReleaseTriggerFactsVerdict
} from './macroReleaseTriggerFacts'

type MacroReleaseOutput = Parameters<typeof macroReleaseTriggerFactsVerdict>[0]

/**
 * 日历发布的内容校验：发布档的论证区必须引用这场发布，三条读数（实际 / 预期 / 前值）要进
 * factId 位置；催化剂写了 calendarEventKey 就必须命中快照里的日历事实。只报规则与细节，不判成败。
 */
export function calendarContentChecks(input: AnalysisValidateContext): readonly AnalysisContentCheckResult[] {
  const results: AnalysisContentCheckResult[] = []
  const output = input.output as Readonly<{ nextCatalysts?: readonly Readonly<{ calendarEventKey?: string }>[] }> | null | undefined
  const catalysts = Array.isArray(output?.nextCatalysts) ? output.nextCatalysts : []
  if (catalysts.length > 0) {
    const calendarEventKeys = new Set(input.snapshot.facts
      .map(fact => fact.evidenceRefId)
      .filter((ref): ref is string => typeof ref === 'string' && ref.startsWith('macro-calendar:'))
      .map(ref => eventKeyOfEvidenceRef(ref))
      .filter((key): key is string => key !== null))
    if (catalysts.some(catalyst => typeof catalyst?.calendarEventKey === 'string' && !calendarEventKeys.has(catalyst.calendarEventKey))) {
      results.push(Object.freeze({ rule: analysisValidationRules.calendarEventKey }))
    }
  }
  const verdict = macroReleaseTriggerFactsVerdict(
    input.output as MacroReleaseOutput,
    input.snapshot.facts,
    {
      moduleId: input.run.moduleId ?? null,
      triggerKey: input.run.triggerKey,
      triggerEventKey: input.run.triggerEventKey ?? null
    }
  )
  if (verdict.kind === 'missing') {
    results.push(Object.freeze({ rule: macroReleaseMissingFieldRule, detail: verdict.detail }))
  }
  if (verdict.kind === 'not-applicable') {
    results.push(Object.freeze({
      rule: macroReleaseMissingFieldRule,
      notApplicable: Object.freeze([verdict.note])
    }))
  }
  return Object.freeze(results)
}
