import type { AnalysisPhase } from '../contracts/analysisRun'

/**
 * 触发键公共形状与派生判据（从产品 `analysis/analysisTriggerSourcePolicy.ts` 迁入平台）。
 *
 * 平台不 import 能力层：通用形状（版本、可闸键、免税键、信号键形）由调用方传入
 * `AnalysisTriggerSourcePolicyBase`；周档/每日兜底前缀、模块闭集与相位表由能力声明
 * （`triggerKeys`）在装配处提供，平台只做拼法与分派。
 */

export type AnalysisTriggerSource = 'calendar-refresh' | 'session-slot' | 'manual'

export type AnalysisRunLine = 'event' | 'calendar' | 'scheduled' | 'news'

export type AnalysisTriggerSourcePolicyBase = Readonly<{
  version: string
  calendarTriggerCondition: string
  gateEligibleTriggerKeys: readonly string[]
  signalTriggerKeyPattern: RegExp
  gateExemptTriggerKeys: readonly string[]
}>

export type AnalysisTriggerSourcePolicyConfig = Readonly<{
  base: AnalysisTriggerSourcePolicyBase
  weeklyRegimeTriggerKeyPrefix: string
  dailyMacroTriggerKey: string
  signalModuleIds: readonly string[]
  signalRulePhases: Readonly<Record<string, 'initial' | 'review'>>
  calendarLineModuleId: string
  isScheduledSlotTriggerKey: (triggerKey: string) => boolean
  /**
   * 显式排期的事件窗口触发（如 `event-trade.plan/conclusion/expiry-review`）：走 event 线
   * （模块闸 pass-through 直接排队），不按数据变化过显著性闸；也不进入 `signal.*` 形状。
   */
  eventLineTriggerKeys?: readonly string[]
}>

export const analysisTriggerSources: readonly AnalysisTriggerSource[] = ['calendar-refresh', 'session-slot', 'manual']

const SIGNAL_RULE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** `signal.<moduleId>.<ruleId>` 的第二段；形状不对返回 `undefined`。 */
function signalModuleSegmentOf(triggerKey: string): string | undefined {
  const parts = triggerKey.split('.')
  if (parts.length !== 3 || parts[0] !== 'signal' || parts[1] === undefined) return undefined
  if (!SIGNAL_RULE_ID_PATTERN.test(parts[1]) || !SIGNAL_RULE_ID_PATTERN.test(parts[2] ?? '')) return undefined
  return parts[1]
}

/** 规则段（第三段），形状不对返回 `undefined`。 */
function signalRuleIdOf(triggerKey: string): string | undefined {
  const parts = triggerKey.split('.')
  if (parts.length !== 3 || parts[0] !== 'signal') return undefined
  const ruleId = parts[2]
  return ruleId !== undefined && SIGNAL_RULE_ID_PATTERN.test(ruleId) ? ruleId : undefined
}

export function createAnalysisTriggerSourcePolicy(config: AnalysisTriggerSourcePolicyConfig) {
  const policy = Object.freeze({
    ...config.base,
    weeklyRegimeTriggerKeyPrefix: config.weeklyRegimeTriggerKeyPrefix
  })

  const isSignalTriggerKey = (triggerKey: string): boolean => config.base.signalTriggerKeyPattern.test(triggerKey)
  const isGateExempt = (triggerKey: string): boolean => config.base.gateExemptTriggerKeys.includes(triggerKey)
  const isGateEligible = (triggerKey: string): boolean =>
    isSignalTriggerKey(triggerKey) || config.base.gateEligibleTriggerKeys.includes(triggerKey)
  const isWeeklyRegimeTriggerKey = (triggerKey: string): boolean =>
    triggerKey.startsWith(config.weeklyRegimeTriggerKeyPrefix)
  const isDailyMacroTriggerKey = (triggerKey: string): boolean => triggerKey === config.dailyMacroTriggerKey
  const eventLineTriggerKeys = new Set(config.eventLineTriggerKeys ?? [])
  const isEventLineTriggerKey = (triggerKey: string): boolean => eventLineTriggerKeys.has(triggerKey)

  const signalModuleOf = (triggerKey: string): string | undefined => {
    if (!isSignalTriggerKey(triggerKey)) return undefined
    const moduleId = signalModuleSegmentOf(triggerKey)
    return moduleId !== undefined && config.signalModuleIds.includes(moduleId) ? moduleId : undefined
  }

  const phaseForNewTriggerKey = (triggerKey: string): AnalysisPhase =>
    isGateEligible(triggerKey) ? 'correction' : 'initial'

  const resolveTriggerKey = (
    source: AnalysisTriggerSource,
    mode: 'initial' | 'refresh',
    slot?: string
  ): string => {
    if (source === 'calendar-refresh') return 'calendar.refresh'
    if (source === 'session-slot') {
      if (!slot) throw new Error('analysis-invalid-request')
      return `schedule.${slot}.open`
    }
    return mode === 'refresh' ? 'manual.refresh' : 'manual.initial'
  }

  const phaseForSignalTriggerKey = (triggerKey: string): AnalysisPhase => {
    const ruleId = signalRuleIdOf(triggerKey)
    return (ruleId === undefined ? undefined : config.signalRulePhases[ruleId]) ?? 'correction'
  }

  const automaticTriggerKeyRules: readonly Readonly<{
    source: 'calendar-refresh' | 'session-slot' | 'weekly-regime' | 'daily-macro' | 'module-signal' | 'event-line'
    matches: (triggerKey: string) => boolean
    sample: string
    decidedByReasonCode: boolean
  }>[] = Object.freeze([
    Object.freeze({ source: 'calendar-refresh' as const, matches: (key: string) => key === 'calendar.refresh', sample: 'calendar.refresh', decidedByReasonCode: true }),
    Object.freeze({ source: 'session-slot' as const, matches: config.isScheduledSlotTriggerKey, sample: 'schedule.asia.open', decidedByReasonCode: true }),
    Object.freeze({
      source: 'weekly-regime' as const, matches: isWeeklyRegimeTriggerKey,
      sample: `${config.weeklyRegimeTriggerKeyPrefix}2026-W51`, decidedByReasonCode: true
    }),
    Object.freeze({ source: 'daily-macro' as const, matches: isDailyMacroTriggerKey, sample: config.dailyMacroTriggerKey, decidedByReasonCode: true }),
    Object.freeze({ source: 'module-signal' as const, matches: isSignalTriggerKey, sample: 'signal.market-state.sharp-move', decidedByReasonCode: false }),
    ...((config.eventLineTriggerKeys ?? []).length === 0
      ? []
      : [Object.freeze({
        source: 'event-line' as const,
        matches: isEventLineTriggerKey,
        sample: config.eventLineTriggerKeys![0]!,
        decidedByReasonCode: true
      })])
  ])

  const analysisRunLineOf = (triggerKey: string): AnalysisRunLine => {
    if (triggerKey === 'news.manual') return 'news'
    if (config.isScheduledSlotTriggerKey(triggerKey)) return 'scheduled'
    if (isEventLineTriggerKey(triggerKey)) return 'event'
    if (isSignalTriggerKey(triggerKey)) {
      /**
       * 日历发布分析（`release-initial` / `release-review`，带相位映射的规则）是显式排期的
       * 事件窗口触发，不再按数据变化过一次显著性闸：它们走事件线，由模块闸（macro-calendar
       * 为 pass-through）直接排队。若按 `calendar` 线走，闸门拿不到「变化」就会判
       * significance-below-threshold，等待行两小时后变成 window-expired（2026-12-23 真机）。
       */
      const ruleId = signalRuleIdOf(triggerKey)
      if (ruleId !== undefined && config.signalRulePhases[ruleId] !== undefined) return 'event'
      return signalModuleOf(triggerKey) === config.calendarLineModuleId ? 'calendar' : 'event'
    }
    return 'calendar'
  }

  return {
    analysisTriggerSourcePolicy: policy,
    analysisTriggerSources,
    isGateEligible,
    isGateExempt,
    isSignalTriggerKey,
    phaseForNewTriggerKey,
    resolveTriggerKey,
    isWeeklyRegimeTriggerKey,
    isDailyMacroTriggerKey,
    automaticTriggerKeyRules,
    phaseForSignalTriggerKey,
    signalModuleOf,
    analysisRunLineOf
  }
}

let configured: ReturnType<typeof createAnalysisTriggerSourcePolicy> | undefined

/** 装配处注入一次触发来源策略；平台只保存已绑定的机制，产品不再保留第二份绑定状态。 */
export function configureAnalysisTriggerSourcePolicy(config: AnalysisTriggerSourcePolicyConfig | undefined): void {
  configured = config === undefined ? undefined : createAnalysisTriggerSourcePolicy(config)
}

export function configuredAnalysisTriggerSourcePolicy(): ReturnType<typeof createAnalysisTriggerSourcePolicy> {
  if (configured === undefined) throw new Error('analysis-trigger-source-policy-unconfigured')
  return configured
}
