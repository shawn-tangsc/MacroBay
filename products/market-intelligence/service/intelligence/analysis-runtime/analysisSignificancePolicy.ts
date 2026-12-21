import type { MacroCalendarProviderObservation } from '@capabilities/event-watch'
import { slotForTriggerKey } from '@capabilities/shared-contracts'
import { slotDedupeDay } from '@capabilities/market-open'
import { marketWatchAnalysisHookContributions } from '@capabilities/market-watch'
import {
  providerReleaseSurprisePolicy,
  providerReleaseSurprises
} from '@capabilities/macro-research/browser'
import {
  configureAnalysisSignificancePolicy,
  configuredAnalysisSignificancePolicy
} from '@platform/ai/analysis-run/run/analysisSignificancePolicy'
import { isGateEligible } from '../analysis-runtime/analysisTriggerSourcePolicy'

/**
 * 产品侧绑定壳：显著性判定机制在 `platform/ai/analysis-run/run/analysisSignificancePolicy`；
 * 这里保留本产品对能力触发判据、会话时段去重键与宏观 provider 意外规则（macro-research）的绑定。
 */
const weeklyRegimeReasonCode = marketWatchAnalysisHookContributions
  .flatMap(contribution => contribution.slots.triggerKeys ?? [])
  .find(declaration => declaration.category === 'market-state-weekly')?.category
if (weeklyRegimeReasonCode === undefined) throw new Error('market-watch-weekly-reason-code-missing')

configureAnalysisSignificancePolicy({
  isGateEligible,
  slotForTriggerKey,
  sessionSlotChangeHash: (slot, now) => `session-slot:${slot}:${slotDedupeDay(now)}`,
  providerSurpriseReasonCode: providerReleaseSurprisePolicy.reasonCode,
  weeklyRegimeReasonCode,
  providerReleaseSurprises: input => providerReleaseSurprises({
    ...input,
    observations: input.observations as readonly MacroCalendarProviderObservation[]
  })
})
const bound = configuredAnalysisSignificancePolicy()

export const analysisSignificancePolicy = bound.analysisSignificancePolicy
export const evaluateSignificance = bound.evaluateSignificance
export const significanceChangeHash = bound.significanceChangeHash
export const sessionSlotReasonCode = bound.sessionSlotReasonCode
export const sessionSlotChangeHash = bound.sessionSlotChangeHash
export type { SignificanceDecision, SignificanceEvaluationInput } from '@platform/ai/analysis-run/run/analysisSignificancePolicy'
