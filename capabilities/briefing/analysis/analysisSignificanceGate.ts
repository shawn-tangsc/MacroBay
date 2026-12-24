import {
  normalizeMacroRouteMonths,
  projectPreviousBaseline,
  type MacroRoute
} from '@capabilities/macro-research'
import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import type { NewsSentimentEscalationRow, NewsSentimentTriggerInput } from '@capabilities/intelligence'
import {
  createAnalysisSignificanceGate as createPlatformAnalysisSignificanceGate,
  formatCalendarReadDiagnostic,
  type SignificanceGateInput as PlatformSignificanceGateInput,
  type SignificanceGateOutcome as PlatformSignificanceGateOutcome,
  type SignificanceModuleGateInput
} from '@platform/ai/analysis-run/run/analysisSignificanceGate'
import {
  configureAnalysisModuleGates,
  moduleGateFor as platformModuleGateFor,
  type ModuleGate
} from '@platform/ai/analysis-run/run/analysisModuleGates'
import type { MacroCalendarProviderObservation } from '@capabilities/event-watch'
import { slotForTriggerKey } from '@capabilities/shared-contracts'
import { marketOpenSessionSlotChangeHash } from '@capabilities/market-open'
import { marketWatchAnalysisHookContributions } from '@capabilities/market-watch'
import { providerReleaseSurprisePolicy, providerReleaseSurprises } from '@capabilities/macro-research/browser'
import {
  configureAnalysisSignificancePolicy as configurePlatformAnalysisSignificancePolicy,
  configuredAnalysisSignificancePolicy as configuredPlatformAnalysisSignificancePolicy,
  type SignificanceDecision,
  type SignificanceEvaluationInput
} from '@platform/ai/analysis-run/run/analysisSignificancePolicy'
import {
  analysisRunLineOf,
  isDailyMacroTriggerKey,
  isEventTradeTriggerKey,
  isGateEligible,
  isWeeklyRegimeTriggerKey,
  signalModuleOf
} from './analysisTriggerSourcePolicy'

export type ModuleGateInput = Readonly<{
  triggerKey: string
  asOf: string
  eventGroupId: string
  newsSentiment?: NewsSentimentTriggerInput | 'missing'
  escalation?: NewsSentimentEscalationRow
  newsEnabledAt?: string
}>

configureAnalysisModuleGates<ModuleGateInput>({
  modules: moduleSignalPolicy.modules,
  contributions: capabilityAnalysisHookContributions,
  // event-trade 三档不是 signal.<module>.* 键形：显式映射到宏观模块的 pass-through 模块闸，
  // 让事件线直接排队；模块未登记时仍 fail-closed（undefined → unregistered）。
  moduleIdOf: triggerKey => isEventTradeTriggerKey(triggerKey) ? 'ust-rates' : signalModuleOf(triggerKey)
})

const weeklyRegimeReasonCode = marketWatchAnalysisHookContributions
  .flatMap(contribution => contribution.slots.triggerKeys ?? [])
  .find(declaration => declaration.category === 'market-state-weekly')?.category
if (weeklyRegimeReasonCode === undefined) throw new Error('market-watch-weekly-reason-code-missing')

configurePlatformAnalysisSignificancePolicy({
  isGateEligible,
  slotForTriggerKey,
  sessionSlotChangeHash: marketOpenSessionSlotChangeHash,
  providerSurpriseReasonCode: providerReleaseSurprisePolicy.reasonCode,
  weeklyRegimeReasonCode,
  providerReleaseSurprises: input => providerReleaseSurprises({
    ...input,
    observations: input.observations as readonly MacroCalendarProviderObservation[]
  })
})
const boundSignificancePolicy = configuredPlatformAnalysisSignificancePolicy()

export const analysisSignificancePolicy = boundSignificancePolicy.analysisSignificancePolicy
export const evaluateSignificance = boundSignificancePolicy.evaluateSignificance
export const significanceChangeHash = boundSignificancePolicy.significanceChangeHash
export const sessionSlotReasonCode = boundSignificancePolicy.sessionSlotReasonCode
export const sessionSlotChangeHash = boundSignificancePolicy.sessionSlotChangeHash
export type { SignificanceDecision, SignificanceEvaluationInput }

/**
 * 产品侧绑定壳：闸门引擎在 `platform/ai/analysis-run/run/analysisSignificanceGate`；
 * 这里保留本产品装配依赖（宏观路由投影、显著性策略、模块闸与周档/每日兜底旁路）的绑定。
 */
export type SignificanceGateDependencies = Readonly<{
  now: () => string
  queryMacroRoute: (input: Readonly<{ asOf: string; months: readonly string[] }>) => Promise<MacroRoute>
  recordDecision: (input: Readonly<{ eventGroupId: string; triggerKey: string; changeHash: string; decision: 'queued' | 'skipped'; reasonCode: string }>) => string | undefined
  updateDecision: (rowId: string, decision: 'skipped', reasonCode: string) => void
  readCalendarReadStreak?: (utcDay: string) => Readonly<{ official: number; provider: number }>
  writeCalendarReadStreak?: (input: Readonly<{ utcDay: string; side: 'official' | 'provider'; count: number; updatedAt: string }>) => void
  newsSentimentForAttempt?: (attemptLedgerId: string, asOf: string) => NewsSentimentTriggerInput | 'missing' | undefined
  escalationForAttempt?: (attemptLedgerId: string) => NewsSentimentEscalationRow | undefined
  newsAnalysisEnabledAt?: () => string | undefined
}>

export type SignificanceGateInput = PlatformSignificanceGateInput
export type SignificanceGateOutcome = PlatformSignificanceGateOutcome<MacroRoute>

export const significanceBypassTriggerKeys = Object.freeze([
  Object.freeze({
    source: 'weekly-regime' as const,
    matches: isWeeklyRegimeTriggerKey,
    reasonCode: analysisSignificancePolicy.reasonCodes.weeklyRegime,
    changeHash: (input: Readonly<{ triggerKey: string; utcDay: string }>) => input.triggerKey
  }),
  Object.freeze({
    source: 'daily-macro' as const,
    matches: isDailyMacroTriggerKey,
    reasonCode: analysisSignificancePolicy.reasonCodes.dailyMacroFallback,
    changeHash: (input: Readonly<{ triggerKey: string; utcDay: string }>) => `${input.triggerKey}:${input.utcDay}`
  })
])

export function createAnalysisSignificanceGate(dependencies: SignificanceGateDependencies) {
  return createPlatformAnalysisSignificanceGate<MacroRoute>({
    now: dependencies.now,
    queryMacroRoute: dependencies.queryMacroRoute,
    recordDecision: dependencies.recordDecision,
    updateDecision: dependencies.updateDecision,
    ...(dependencies.readCalendarReadStreak === undefined ? {} : { readCalendarReadStreak: dependencies.readCalendarReadStreak }),
    ...(dependencies.writeCalendarReadStreak === undefined ? {} : { writeCalendarReadStreak: dependencies.writeCalendarReadStreak }),
    moduleGateFor: (triggerKey) => {
      const gate = platformModuleGateFor<ModuleGateInput>(triggerKey)
      return gate === undefined
        ? undefined
        : ((input: SignificanceModuleGateInput) => gate(input as unknown as ModuleGateInput)) as ModuleGate<SignificanceModuleGateInput>
    },
    moduleGateInputsForAttempt: (attemptLedgerId, asOf) => {
      const newsSentiment = attemptLedgerId === undefined
        ? undefined
        : dependencies.newsSentimentForAttempt?.(attemptLedgerId, asOf)
      const escalation = attemptLedgerId === undefined
        ? undefined
        : dependencies.escalationForAttempt?.(attemptLedgerId)
      const newsEnabledAt = dependencies.newsAnalysisEnabledAt?.()
      return {
        ...(newsSentiment === undefined ? {} : { newsSentiment }),
        ...(escalation === undefined ? {} : { escalation }),
        ...(newsEnabledAt === undefined ? {} : { newsEnabledAt })
      }
    },
    evaluateSignificance,
    significanceReasonCodes: analysisSignificancePolicy.reasonCodes,
    projectPreviousBaseline: snapshot => projectPreviousBaseline(snapshot as never),
    normalizeMacroRouteMonths,
    analysisRunLineOf,
    isGateEligible,
    significanceBypassTriggerKeys
  })
}

export { formatCalendarReadDiagnostic }
export type { MacroRoute }
