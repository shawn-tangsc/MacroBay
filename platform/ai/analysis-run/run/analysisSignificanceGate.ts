import type { ModuleGate, ModuleGateDecision } from './analysisModuleGates'
import type { SignificanceDecision, SignificanceEvaluationInput } from './analysisSignificancePolicy'
import type { SignificanceCalendarEventLike, SignificanceProviderObservationLike, SignificanceSignal } from './significanceChangeMatcher'

/**
 * 显著性闸门的通用引擎（从产品 `analysis/analysisSignificanceGate.ts` 迁入平台）。
 *
 * 平台不 import 能力层：宏观路由读口、基线投影、模块/能力触发判据、显著性策略与旁路原因码
 * 全部经 `dependencies` 注入；这里只保留闸门顺序、日历不可读兜底与账本记录。
 */

export type MacroRouteLike = Readonly<{
  official: Readonly<{ state: 'available' | 'unavailable'; reasonCode?: string; facts: readonly unknown[] }>
  provider: Readonly<{ state: 'available' | 'unavailable'; reasonCode?: string; facts: readonly unknown[] }>
  months: readonly string[]
  asOf: string
}>

type ReadStreak = Readonly<{ official: number; provider: number }>

export type PreviousSignificanceBaselineLike = Readonly<{
  values: ReadonlyMap<string, string | null>
  asOf: string
}>

export type SignificanceModuleGateInput = Readonly<{
  triggerKey: string
  asOf: string
  eventGroupId: string
  [key: string]: unknown
}>

export type SignificanceBypassTriggerKey = Readonly<{
  source: 'weekly-regime' | 'daily-macro'
  matches: (triggerKey: string) => boolean
  reasonCode: string
  changeHash: (input: Readonly<{ triggerKey: string; utcDay: string }>) => string
}>

function nextReadStreaks(route: MacroRouteLike, streak: ReadStreak): ReadStreak {
  const step = (side: MacroRouteLike['official'] | MacroRouteLike['provider'], previous: number): number => {
    if (side.state === 'available') return 0
    if (side.reasonCode === 'not-wired') return previous
    return previous + 1
  }
  return Object.freeze({
    official: step(route.official, streak.official),
    provider: step(route.provider, streak.provider)
  })
}

/**
 * 日历读不到时，闸门不许把「不知道」判成「没有变化」。
 * 只改一种判定：本来会因「变化低于阈值」被跳过的，改判为放行（fail-open）；同侧连续两次
 * 不可读后兜底关闭，预算/间隔/时段拒绝理由一律不透支。
 */
function evaluateCalendarSignificance(
  input: SignificanceEvaluationInput,
  route: MacroRouteLike,
  streak: ReadStreak,
  deps: Pick<SignificanceGateDependencies, 'evaluateSignificance' | 'significanceReasonCodes'>
): Readonly<{ decision: SignificanceDecision; streaks: ReadStreak }> {
  const decision = deps.evaluateSignificance(input)
  const streaks = nextReadStreaks(route, streak)
  const unreadable = [['official', route.official, streaks.official], ['provider', route.provider, streaks.provider]] as const
  const failOpenAllowed = unreadable.some(([, side, count]) =>
    side.state === 'unavailable' && side.reasonCode !== 'not-wired' && count <= 2)
  if (!failOpenAllowed) return { decision, streaks }
  if (decision.decision !== 'skipped' || decision.reasonCode !== deps.significanceReasonCodes.belowThreshold) {
    return { decision, streaks }
  }
  return {
    decision: Object.freeze({
      ...decision, decision: 'queued' as const,
      reasonCode: deps.significanceReasonCodes.calendarUnavailable, signals: Object.freeze([])
    }),
    streaks
  }
}

/** 一行诊断，专门回答「这次为什么要/不要按读不到处理」。 */
export function formatCalendarReadDiagnostic(route: MacroRouteLike): string {
  return JSON.stringify({
    kind: 'analysis-calendar-read',
    official: { state: route.official.state, reasonCode: route.official.reasonCode ?? null },
    provider: { state: route.provider.state, reasonCode: route.provider.reasonCode ?? null },
    asOf: route.asOf, months: route.months
  })
}

function flattenBaseline(route: MacroRouteLike) {
  return {
    official: route.official.facts as readonly SignificanceCalendarEventLike[],
    provider: route.provider.facts as readonly SignificanceProviderObservationLike[],
    months: route.months,
    asOf: route.asOf
  }
}

export type SignificanceGateDependencies<TRoute extends MacroRouteLike = MacroRouteLike> = Readonly<{
  now: () => string
  queryMacroRoute: (input: Readonly<{ asOf: string; months: readonly string[] }>) => Promise<TRoute>
  recordDecision: (input: Readonly<{ eventGroupId: string; triggerKey: string; changeHash: string; decision: 'queued' | 'skipped'; reasonCode: string }>) => string | undefined
  updateDecision: (rowId: string, decision: 'skipped', reasonCode: string) => void
  readCalendarReadStreak?: (utcDay: string) => Readonly<{ official: number; provider: number }>
  writeCalendarReadStreak?: (input: Readonly<{ utcDay: string; side: 'official' | 'provider'; count: number; updatedAt: string }>) => void
  /** 能力注入：模块判据表、显著性策略、宏观路由基线/月份规范化、旁路原因码。 */
  moduleGateFor: (triggerKey: string) => ModuleGate<SignificanceModuleGateInput> | undefined
  moduleGateInputsForAttempt?: (attemptLedgerId: string | undefined, asOf: string) => Readonly<Record<string, unknown>>
  evaluateSignificance: (input: SignificanceEvaluationInput) => SignificanceDecision
  significanceReasonCodes: Readonly<{
    belowThreshold: string
    calendarUnavailable: string
    confirmed: string
    providerSurprise: string
    weeklyRegime: string
    dailyMacroFallback: string
  }>
  projectPreviousBaseline: (snapshot: Readonly<{ facts: readonly unknown[]; asOf: string }> | undefined | null) => PreviousSignificanceBaselineLike | null
  normalizeMacroRouteMonths: (asOf: string, previousAsOf: string | null) => readonly string[]
  analysisRunLineOf: (triggerKey: string) => string
  isGateEligible: (triggerKey: string) => boolean
  significanceBypassTriggerKeys: readonly SignificanceBypassTriggerKey[]
}>

export type SignificanceGateInput = Readonly<{
  eventGroupId: string
  triggerKey: string
  asOf: string
  previousSnapshot: Readonly<{ facts: readonly unknown[]; asOf: string }> | undefined | null
  attemptLedgerId?: string
}>

export type SignificanceGateOutcome<TRoute extends MacroRouteLike = MacroRouteLike> = Readonly<{
  decision: 'queued' | 'skipped'
  reasonCode: string | null
  signals: readonly SignificanceSignal[]
  triggeredEventKeys: ReadonlySet<string>
  route: TRoute | null
  usedPreviousAsOf: string | null
  dailyQuota: { readonly used: number; readonly limit: number } | null
  decisionRowId: string | null
}>

export function createAnalysisSignificanceGate<TRoute extends MacroRouteLike = MacroRouteLike>(
  dependencies: SignificanceGateDependencies<TRoute>
) {
  const utcDayOf = (now: string): string => now.slice(0, 10)
  const memoryStreak = { official: 0, provider: 0 }
  const calendarReadStreak = (now: string): ReadStreak =>
    dependencies.readCalendarReadStreak?.(utcDayOf(now)) ?? memoryStreak
  const persistCalendarReadStreak = (now: string, next: ReadStreak): void => {
    if (!dependencies.writeCalendarReadStreak) {
      memoryStreak.official = next.official
      memoryStreak.provider = next.provider
      return
    }
    const utcDay = utcDayOf(now)
    for (const side of ['official', 'provider'] as const) {
      if (next[side] !== memoryStreak[side] || next[side] !== calendarReadStreak(now)[side]) {
        dependencies.writeCalendarReadStreak({ utcDay, side, count: next[side], updatedAt: now })
      }
    }
    memoryStreak.official = next.official
    memoryStreak.provider = next.provider
  }
  const persistenceWired = dependencies.readCalendarReadStreak !== undefined && dependencies.writeCalendarReadStreak !== undefined
  if (!persistenceWired) {
    console.warn('[analysis] calendar-read streak falls back to process memory: persistence is not wired')
  }
  return {
    async evaluate(input: SignificanceGateInput): Promise<SignificanceGateOutcome<TRoute>> {
      const line = dependencies.analysisRunLineOf(input.triggerKey)
      if (line === 'event') {
        const moduleGate = dependencies.moduleGateFor(input.triggerKey)
        if (moduleGate === undefined) throw new Error('analysis-trigger-key-unregistered')
        const moduleInputs = dependencies.moduleGateInputsForAttempt?.(input.attemptLedgerId, input.asOf)
        const moduleVerdict: ModuleGateDecision = moduleGate({
          triggerKey: input.triggerKey,
          asOf: input.asOf,
          eventGroupId: input.eventGroupId,
          ...(moduleInputs ?? {})
        })
        if (moduleVerdict.decision === 'skipped') {
          if (input.attemptLedgerId !== undefined) dependencies.updateDecision(input.attemptLedgerId, 'skipped', moduleVerdict.reasonCode)
          return { decision: 'skipped', reasonCode: moduleVerdict.reasonCode, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
        }
        return { decision: 'queued', reasonCode: null, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
      }
      for (const bypass of dependencies.significanceBypassTriggerKeys) {
        if (!bypass.matches(input.triggerKey)) continue
        const recordedRowId = dependencies.recordDecision({
          eventGroupId: input.eventGroupId,
          triggerKey: input.triggerKey,
          changeHash: bypass.changeHash({ triggerKey: input.triggerKey, utcDay: utcDayOf(dependencies.now()) }),
          decision: 'queued',
          reasonCode: bypass.reasonCode
        }) ?? null
        return { decision: 'queued', reasonCode: bypass.reasonCode, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: recordedRowId }
      }
      if (!dependencies.isGateEligible(input.triggerKey)) {
        return { decision: 'queued', reasonCode: null, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
      }
      let recordedRowId: string | null = null
      const previous = dependencies.projectPreviousBaseline(input.previousSnapshot)
      const now = dependencies.now()
      const route = await dependencies.queryMacroRoute({
        asOf: input.asOf,
        months: dependencies.normalizeMacroRouteMonths(input.asOf, previous?.asOf ?? null)
      })
      const evaluated = evaluateCalendarSignificance({
        triggerKey: input.triggerKey,
        now,
        previousAsOf: previous?.asOf ?? null,
        current: flattenBaseline(route),
        previous: previous?.values ?? null
      }, route, calendarReadStreak(now), dependencies)
      persistCalendarReadStreak(now, evaluated.streaks)
      const decision = evaluated.decision
      if (decision.reasonCode !== null) {
        if (input.attemptLedgerId !== undefined && decision.decision === 'skipped') {
          dependencies.updateDecision(input.attemptLedgerId, 'skipped', decision.reasonCode)
        } else {
          recordedRowId = dependencies.recordDecision({
            eventGroupId: input.eventGroupId, triggerKey: input.triggerKey, changeHash: decision.changeHash,
            decision: decision.decision, reasonCode: decision.reasonCode
          }) ?? null
        }
      }
      return {
        decision: decision.decision, reasonCode: decision.reasonCode, signals: decision.signals,
        triggeredEventKeys: new Set(decision.signals.map(signal => signal.eventKey)),
        route, usedPreviousAsOf: previous?.asOf ?? null, dailyQuota: decision.dailyQuota, decisionRowId: recordedRowId
      }
    }
  }
}
