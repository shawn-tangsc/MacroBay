import type { AnalysisValidateContext, AnalysisValidationVerdict } from '@platform/ai/analysis-run/contracts/hooks'
import { ANALYSIS_ERROR_CODES } from '@platform/ai/analysis-run/contracts/analysisErrorCodes'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { VERDICT_HORIZON_MS } from '../contracts/verdictRecord'
import { watchableReadingsOfSnapshotFacts, watchableReadingKeyOf } from '../contracts/watchableReadings'

import { dailyStrategyInstruments } from './dailyStrategyBase'
import {
  parseStrategyCallOutput,
  resolveStrategyCallReferences,
  strategyCallUnknownReadingRefs,
  type PreviousCallState,
  type StrategyCallValidationContext
} from './strategyCallShape'
import { analysisPostCardOf, withoutEmptyAnalysisPostCard } from './analysisPostCard'

/** 本次可选读数键（`capability:metric:subject`）：只允许注册表里且在本次快照里实际存在的读数。 */
export function allowedReadingsOfSnapshot(snapshot: Pick<EvidenceSnapshot, 'facts'>): readonly string[] {
  return watchableReadingsOfSnapshotFacts(snapshot.facts).map(watchableReadingKeyOf)
}

/** 句柄 → 内部 id（与平台提示词/校验同一份句柄映射）。 */
export function factHandlesOfSnapshot(snapshot: Pick<EvidenceSnapshot, 'facts' | 'evidenceRefs'>): ReadonlyMap<string, string> {
  const map = buildAnalysisReferenceMap({ facts: snapshot.facts, evidenceRefs: snapshot.evidenceRefs })
  return new Map([...map.factHandleById].map(([factId, handle]) => [handle, factId]))
}

/** 从快照的 previous-call-state / previous-call-direction-24h 事实还原每只标的上一条判断状态。 */
export function previousCallsOfSnapshot(snapshot: Pick<EvidenceSnapshot, 'facts'>): Readonly<Record<string, PreviousCallState>> | undefined {
  const states: Record<string, PreviousCallState> = {}
  for (const entry of snapshot.facts) {
    if (entry.metric !== 'previous-call-state') continue
    const instrument = entry.subject.toLowerCase()
    const value = entry.value
    if (value === 'available') {
      const direction = snapshot.facts.find(fact =>
        fact.subject === entry.subject && fact.metric === 'previous-call-direction-24h')?.value
      states[instrument] = direction === 'bullish' || direction === 'bearish' || direction === 'range' || direction === 'no-call'
        ? { state: 'available', direction24h: direction }
        : { state: 'unreadable' }
    } else if (value === 'unreadable') {
      states[instrument] = { state: 'unreadable' }
    } else {
      states[instrument] = { state: 'none' }
    }
  }
  return Object.keys(states).length === 0 ? undefined : states
}

export function dailyStrategyValidationContextOf(input: Readonly<{
  snapshot: Pick<EvidenceSnapshot, 'facts' | 'evidenceRefs'>
  now: string
  instruments?: readonly string[]
  previousCalls?: Readonly<Record<string, PreviousCallState>>
  allowPriorLevels?: boolean
}>): StrategyCallValidationContext {
  const publishedAt = input.now
  const expiresAt24h = new Date(Date.parse(publishedAt) + VERDICT_HORIZON_MS['24h']).toISOString()
  const previousCalls = input.previousCalls ?? previousCallsOfSnapshot(input.snapshot)
  return {
    instruments: input.instruments ?? dailyStrategyInstruments(),
    publishedAt,
    expiresAt24h,
    factIdByHandle: factHandlesOfSnapshot(input.snapshot),
    allowedReadings: allowedReadingsOfSnapshot(input.snapshot),
    ...(previousCalls === undefined ? {} : { previousCalls }),
    ...(input.allowPriorLevels === undefined ? {} : { allowPriorLevels: input.allowPriorLevels })
  }
}

/**
 * 08:00 策略档输出校验：形状 + 引用事实核对；不读句子、不做内容/句式门禁。
 * 形状不合法 → 失败（`invalid-output-schema`）；事实对不上（readingRefs 解析不到）→ 先回问一次
 * （`missing-evidence`），settleContent 时照发并带注记。
 */
export function validateDailyStrategyOutput(input: AnalysisValidateContext): AnalysisValidationVerdict<unknown> {
  const context = dailyStrategyValidationContextOf({
    snapshot: input.snapshot,
    now: input.now
  })
  const output = withoutEmptyAnalysisPostCard(input.output)
  const postCard = typeof output === 'object' && output !== null && !Array.isArray(output)
    ? analysisPostCardOf((output as Record<string, unknown>).postCard)
    : undefined
  const parsed = parseStrategyCallOutput(output, context)
  if (!parsed.ok) {
    return {
      ok: false,
      errorCode: ANALYSIS_ERROR_CODES.invalidOutputSchema,
      detailCode: parsed.defect,
      rule: parsed.defect
    }
  }
  const unknownRefs = strategyCallUnknownReadingRefs(parsed.value, context)
  if (unknownRefs.length > 0) {
    if (input.settleContent === true) {
      return {
        ok: true,
        output: {
          strategyCall: resolveStrategyCallReferences(parsed.value, context),
          ...(postCard === undefined ? {} : { postCard })
        },
        contentNotes: [{ rule: 'fact:unknown-reading-ref', detail: unknownRefs.join(',') }]
      }
    }
    return {
      ok: false,
      errorCode: ANALYSIS_ERROR_CODES.missingEvidence,
      detailCode: 'fact:unknown-reading-ref',
      rule: 'fact:unknown-reading-ref',
      detail: unknownRefs.join(',')
    }
  }
  return {
    ok: true,
    output: {
      strategyCall: resolveStrategyCallReferences(parsed.value, context),
      ...(postCard === undefined ? {} : { postCard })
    }
  }
}
