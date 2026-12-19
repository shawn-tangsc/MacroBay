import type { AnalysisPhase } from '@capabilities/briefing/browser'
import {
  signalRuleIdOfTriggerKey,
  type ModuleSignalModuleId
} from '@capabilities/briefing/browser'
import { signalModuleIdOfTriggerKey } from '@capabilities/briefing/browser'
import {
  analysisTriggerSourcePolicy as sharedAnalysisTriggerSourcePolicy,
  analysisTriggerSources,
  isGateEligible,
  isGateExempt,
  isSignalTriggerKey,
  phaseForNewTriggerKey,
  resolveTriggerKey,
  type AnalysisTriggerSource
} from '@capabilities/shared-contracts'
import { isScheduledSlotTriggerKey } from '@capabilities/shared-contracts'
import { dailyMacroTriggerPolicy, isDailyMacroTriggerKey } from '@capabilities/market-watch/browser'
import { MARKET_STATE_WEEKLY_TRIGGER_PREFIX } from '@capabilities/market-watch'

/**
 * 触发键的公共形状/拼法在 `@capabilities/shared-contracts`；各能力只声明自己的前缀与规则名。
 * 本文件是产品侧的组合壳：保留本产品消费的旧导出，周档前缀来自 market-watch 能力。
 */
export const analysisTriggerSourcePolicy = Object.freeze({
  ...sharedAnalysisTriggerSourcePolicy,
  weeklyRegimeTriggerKeyPrefix: MARKET_STATE_WEEKLY_TRIGGER_PREFIX
})

export {
  analysisTriggerSources,
  isGateEligible,
  isGateExempt,
  isSignalTriggerKey,
  phaseForNewTriggerKey,
  resolveTriggerKey,
  type AnalysisTriggerSource
}

/** 是不是周档那次运行（按前缀认，周号在键里）。 */
export function isWeeklyRegimeTriggerKey(triggerKey: string): boolean {
  return triggerKey.startsWith(analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix)
}

/**
 * 能产生一次**自动**分析的触发键来源：冻结入口按它登记，推送守卫按它逐类问「这一类有没有留下原因码」。
 */
export const automaticTriggerKeyRules: readonly Readonly<{
  source: 'calendar-refresh' | 'session-slot' | 'weekly-regime' | 'daily-macro' | 'module-signal'
  matches: (triggerKey: string) => boolean
  sample: string
  decidedByReasonCode: boolean
}>[] = Object.freeze([
  Object.freeze({ source: 'calendar-refresh' as const, matches: (key: string) => key === 'calendar.refresh', sample: 'calendar.refresh', decidedByReasonCode: true }),
  Object.freeze({ source: 'session-slot' as const, matches: isScheduledSlotTriggerKey, sample: 'schedule.asia.open', decidedByReasonCode: true }),
  Object.freeze({
    source: 'weekly-regime' as const, matches: isWeeklyRegimeTriggerKey,
    sample: `${analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix}2026-W51`, decidedByReasonCode: true
  }),
  Object.freeze({ source: 'daily-macro' as const, matches: isDailyMacroTriggerKey, sample: dailyMacroTriggerPolicy.triggerKey, decidedByReasonCode: true }),
  Object.freeze({ source: 'module-signal' as const, matches: isSignalTriggerKey, sample: 'signal.market-state.sharp-move', decidedByReasonCode: false })
])

/**
 * 信号规则 → 运行相位：日历发布首份/复盘两份分析，相位跟着规则名分开。
 */
const phaseBySignalRule: Readonly<Record<string, AnalysisPhase>> = Object.freeze({
  'release-initial': 'initial',
  'release-review': 'review'
})

export function phaseForSignalTriggerKey(triggerKey: string): AnalysisPhase {
  const ruleId = signalRuleIdOfTriggerKey(triggerKey)
  return (ruleId === undefined ? undefined : phaseBySignalRule[ruleId]) ?? 'correction'
}

export function signalModuleOf(triggerKey: string): ModuleSignalModuleId | undefined {
  if (!isSignalTriggerKey(triggerKey)) return undefined
  return signalModuleIdOfTriggerKey(triggerKey)
}

/**
 * Which budget line a delivery belongs to. One function, so the day and the hour and the quota
 * cannot disagree about the same attempt.
 */
export type AnalysisRunLine = 'event' | 'calendar' | 'scheduled' | 'news'

export function analysisRunLineOf(triggerKey: string): AnalysisRunLine {
  if (triggerKey === 'news.manual') return 'news'
  if (isScheduledSlotTriggerKey(triggerKey)) return 'scheduled'
  if (isSignalTriggerKey(triggerKey)) {
    return signalModuleOf(triggerKey) === 'macro-calendar' ? 'calendar' : 'event'
  }
  return 'calendar'
}
