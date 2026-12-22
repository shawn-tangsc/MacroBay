import type { AnalysisPhase } from '../contracts/analysisRun'
import { hashAnalysisJson } from '../freeze/hash'
import { decideBudget, type DailyQuota } from './budgetPolicy'
import {
  diffSignificance,
  type PreviousFactKey,
  type SignificanceBaseline,
  type SignificanceProviderObservationLike,
  type SignificanceSignal
} from './significanceChangeMatcher'

/**
 * 分析显著性策略的通用机制（从产品 `analysis/analysisSignificancePolicy.ts` 迁入平台）。
 *
 * 平台不 import 能力层：哪些触发键进闸（`isGateEligible`）、会话时段的读取/去重键、
 * provider 发布的「意外」判据与 reasonCode 都由调用方在装配处传入；平台只保存公共形状、
 * 原因码与判定顺序。额度已退役（`decideBudget` 恒放行），这里只保留返回形状。
 */

export type ProviderReleaseSurprise = Readonly<{
  eventKey: string
  titleKey: string
  actual: string
  consensus: string
}>

export type AnalysisSignificancePolicyDeps = Readonly<{
  isGateEligible: (triggerKey: string) => boolean
  slotForTriggerKey: (triggerKey: string) => string | null
  sessionSlotChangeHash: (slot: string, now: string) => string
  providerSurpriseReasonCode: string
  weeklyRegimeReasonCode: string
  providerReleaseSurprises: (input: Readonly<{
    observations: readonly SignificanceProviderObservationLike[]
    previous: ReadonlyMap<PreviousFactKey, string | null> | null
    previousAsOf: string | null
    asOf: string
  }>) => readonly ProviderReleaseSurprise[]
}>

export type SignificanceDecision = Readonly<{
  decision: 'queued' | 'skipped'
  reasonCode: string | null
  phase: AnalysisPhase | null
  signals: readonly SignificanceSignal[]
  changeHash: string
  dailyQuota: DailyQuota | null
}>

export type SignificanceEvaluationInput = Readonly<{
  triggerKey: string
  now: string
  previousAsOf: string | null
  current: SignificanceBaseline
  previous: ReadonlyMap<PreviousFactKey, string | null> | null
}>

export function significanceChangeHash(signals: readonly SignificanceSignal[]): string {
  return hashAnalysisJson(signals
    .map(signal => [signal.kind, signal.eventKey, signal.metric, signal.previousValue, signal.value])
    .sort((left, right) => left.join('\u0000').localeCompare(right.join('\u0000'))))
}

function sessionSlotReasonCode(slot: string): string {
  if (slot === 'europe') return 'session-slot-europe'
  if (slot === 'us') return 'session-slot-us'
  return 'session-slot-asia'
}

function toProviderSurpriseSignal(surprise: ProviderReleaseSurprise): SignificanceSignal {
  return Object.freeze({
    kind: 'provider-surprise', eventKey: surprise.eventKey, titleKey: surprise.titleKey, metric: 'actual',
    importance: 'high', previousValue: null, value: surprise.actual,
    expectedValue: surprise.consensus
  })
}

export function createAnalysisSignificancePolicy(deps: AnalysisSignificancePolicyDeps) {
  const analysisSignificancePolicy = Object.freeze({
    version: 'marketAnalysisSignificancePolicy.v2',
    triggerableImportance: 'high' as const,
    reasonCodes: Object.freeze({
      confirmed: 'significance-confirmed',
      belowThreshold: 'significance-below-threshold',
      providerSurprise: deps.providerSurpriseReasonCode,
      sessionSlotAsia: 'session-slot-asia',
      sessionSlotEurope: 'session-slot-europe',
      sessionSlotUs: 'session-slot-us',
      invalidInput: 'invalid-significance-input',
      calendarUnavailable: 'calendar-unavailable',
      weeklyRegime: deps.weeklyRegimeReasonCode,
      dailyMacroFallback: 'macro-daily-fallback'
    })
  })

  const evaluateSignificance = (input: SignificanceEvaluationInput): SignificanceDecision => {
    const decide = (
      kind: 'queued' | 'skipped',
      reasonCode: string | null,
      signals: readonly SignificanceSignal[],
      phase: AnalysisPhase | null = null,
      changeHash = significanceChangeHash(signals),
      dailyQuota: DailyQuota | null = null
    ): SignificanceDecision => ({ decision: kind, reasonCode, phase, signals, changeHash, dailyQuota })
    if (!deps.isGateEligible(input.triggerKey)) return decide('queued', null, [])
    const slot = deps.slotForTriggerKey(input.triggerKey)
    if (slot !== null) {
      return decide('queued', sessionSlotReasonCode(slot), [], 'correction', deps.sessionSlotChangeHash(slot, input.now))
    }
    const signals = diffSignificance(input.previous, input.current, input.previousAsOf)
      .filter(signal => signal.importance === analysisSignificancePolicy.triggerableImportance)
    const surprises = deps.providerReleaseSurprises({
      observations: input.current.provider,
      previous: input.previous,
      previousAsOf: input.previousAsOf,
      asOf: input.current.asOf
    })
    const surpriseSignals = surprises.map(toProviderSurpriseSignal)
    const releasedProviderKeys = new Set(input.current.provider
      .filter(observation => (observation as SignificanceProviderObservationLike & { lifecycleState?: string }).lifecycleState === 'released')
      .map(observation => observation.eventKey))
    const triggering = signals.filter(signal => !releasedProviderKeys.has(signal.eventKey))
    const surprisedKeys = new Set(surprises.map(surprise => surprise.eventKey))
    const reported = [...signals.filter(signal => !surprisedKeys.has(signal.eventKey)), ...surpriseSignals]
    if (triggering.length > 0) return decide('queued', analysisSignificancePolicy.reasonCodes.confirmed, reported, 'correction')
    if (surpriseSignals.length > 0) return decide('queued', analysisSignificancePolicy.reasonCodes.providerSurprise, reported, 'correction')
    return decide('skipped', analysisSignificancePolicy.reasonCodes.belowThreshold, [])
  }

  return {
    analysisSignificancePolicy,
    evaluateSignificance,
    significanceChangeHash,
    sessionSlotReasonCode,
    sessionSlotChangeHash: deps.sessionSlotChangeHash
  }
}

let configured: ReturnType<typeof createAnalysisSignificancePolicy> | undefined

/** 装配处注入一次显著性策略；平台只保存已绑定的机制，产品不再保留第二份绑定状态。 */
export function configureAnalysisSignificancePolicy(deps: AnalysisSignificancePolicyDeps | undefined): void {
  configured = deps === undefined ? undefined : createAnalysisSignificancePolicy(deps)
}

export function configuredAnalysisSignificancePolicy(): ReturnType<typeof createAnalysisSignificancePolicy> {
  if (configured === undefined) throw new Error('analysis-significance-policy-unconfigured')
  return configured
}
