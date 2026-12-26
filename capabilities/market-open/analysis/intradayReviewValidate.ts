import type { AnalysisValidateContext, AnalysisValidationVerdict } from '@platform/ai/analysis-run/contracts/hooks'
import { ANALYSIS_ERROR_CODES } from '@platform/ai/analysis-run/contracts/analysisErrorCodes'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import { factHandlesOfSnapshot } from './dailyStrategyValidate'
import {
  parseIntradayReviewOutput,
  resolveIntradayReviewReferences,
  intradayReviewUnknownReadingRefs,
  type IntradayReviewValidationContext
} from './intradayReviewShape'
import { analysisPostCardOf, withoutEmptyAnalysisPostCard } from './analysisPostCard'

/** 该版有 24 小时判断的标的（快照里 `original-direction-24h` 事实；no-call 不在此列）。 */
export function intradayReviewInstrumentsOfSnapshot(snapshot: Pick<EvidenceSnapshot, 'facts'>): readonly string[] {
  const instruments = new Set<string>()
  for (const fact of snapshot.facts) {
    if (fact.metric !== 'original-direction-24h') continue
    if (fact.value === 'bullish' || fact.value === 'bearish' || fact.value === 'range') instruments.add(fact.subject)
  }
  return [...instruments]
}

export function intradayReviewValidationContextOf(input: Readonly<{
  snapshot: Pick<EvidenceSnapshot, 'facts' | 'evidenceRefs'>
  instruments?: readonly string[]
}>): IntradayReviewValidationContext {
  return {
    instruments: input.instruments ?? intradayReviewInstrumentsOfSnapshot(input.snapshot),
    factIdByHandle: factHandlesOfSnapshot(input.snapshot)
  }
}

/**
 * 盘中复判输出校验：形状 + 引用事实核对；不读句子、不做内容/句式门禁。
 * 形状不合法 → 失败；事实对不上 → 先回问一次，settleContent 时照发带注。
 */
export function validateIntradayReviewOutput(input: AnalysisValidateContext): AnalysisValidationVerdict<unknown> {
  const context = intradayReviewValidationContextOf({ snapshot: input.snapshot })
  const output = withoutEmptyAnalysisPostCard(input.output)
  const postCard = typeof output === 'object' && output !== null && !Array.isArray(output)
    ? analysisPostCardOf((output as Record<string, unknown>).postCard)
    : undefined
  const parsed = parseIntradayReviewOutput(output, context)
  if (!parsed.ok) {
    return {
      ok: false,
      errorCode: ANALYSIS_ERROR_CODES.invalidOutputSchema,
      detailCode: parsed.defect,
      rule: parsed.defect
    }
  }
  const unknownRefs = intradayReviewUnknownReadingRefs(parsed.value, context)
  if (unknownRefs.length > 0) {
    if (input.settleContent === true) {
      return {
        ok: true,
        output: {
          intradayReview: resolveIntradayReviewReferences(parsed.value, context),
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
      intradayReview: resolveIntradayReviewReferences(parsed.value, context),
      ...(postCard === undefined ? {} : { postCard })
    }
  }
}
