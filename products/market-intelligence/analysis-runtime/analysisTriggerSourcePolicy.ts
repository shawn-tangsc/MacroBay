import { analysisTriggerSourcePolicy as sharedAnalysisTriggerSourcePolicy } from '@capabilities/shared-contracts'
import { isScheduledSlotTriggerKey } from '@capabilities/shared-contracts'
import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { marketWatchAnalysisHookContributions } from '@capabilities/market-watch'
import { macroResearchAnalysisHookContributions } from '@capabilities/macro-research'
import { eventWatchAnalysisHookContributions } from '@capabilities/event-watch'
import {
  configureAnalysisTriggerSourcePolicy,
  configuredAnalysisTriggerSourcePolicy,
  type AnalysisRunLine as PlatformAnalysisRunLine,
  type AnalysisTriggerSourcePolicyBase,
  type AnalysisTriggerSource as PlatformAnalysisTriggerSource
} from '@platform/ai/analysis-run/run/analysisTriggerSourcePolicy'

/**
 * 产品侧绑定壳：触发键公共拼法/派生判据在
 * `platform/ai/analysis-run/run/analysisTriggerSourcePolicy`；这里把能力声明的
 * `triggerKeys` 前缀（周档、每日兜底、日历线）与产品模块闭集交给平台，调用方一行不改。
 *
 * `signalRulePhases` 是日历发布首份/复盘的相位映射，仍由事件能力口径绑定（hook 尚未声明规则相位）。
 */
const weeklyTriggerKeyPrefix = marketWatchAnalysisHookContributions
  .flatMap(contribution => contribution.slots.triggerKeys ?? [])
  .find(declaration => declaration.category === 'market-state-weekly')?.prefix
if (weeklyTriggerKeyPrefix === undefined) throw new Error('market-watch-weekly-trigger-key-missing')

const dailyMacroTriggerKey = macroResearchAnalysisHookContributions
  .flatMap(contribution => contribution.slots.triggerKeys ?? [])
  .find(declaration => declaration.category === 'macroDaily')?.prefix
if (dailyMacroTriggerKey === undefined) throw new Error('macro-research-daily-trigger-key-missing')

const calendarLineModuleId = eventWatchAnalysisHookContributions
  .flatMap(contribution => contribution.slots.triggerKeys ?? [])
  .find(declaration => declaration.category === 'macroRelease')?.moduleId ?? 'macro-calendar'

const signalRulePhases = Object.freeze({
  'release-initial': 'initial' as const,
  'release-review': 'review' as const
})

configureAnalysisTriggerSourcePolicy({
  base: sharedAnalysisTriggerSourcePolicy as AnalysisTriggerSourcePolicyBase,
  weeklyRegimeTriggerKeyPrefix: weeklyTriggerKeyPrefix,
  dailyMacroTriggerKey,
  signalModuleIds: moduleSignalPolicy.modules,
  signalRulePhases,
  calendarLineModuleId,
  isScheduledSlotTriggerKey
})
const bound = configuredAnalysisTriggerSourcePolicy()

export const analysisTriggerSourcePolicy = bound.analysisTriggerSourcePolicy
export const analysisTriggerSources = bound.analysisTriggerSources
export const isGateEligible = bound.isGateEligible
export const isGateExempt = bound.isGateExempt
export const isSignalTriggerKey = bound.isSignalTriggerKey
export const phaseForNewTriggerKey = bound.phaseForNewTriggerKey
export const resolveTriggerKey = bound.resolveTriggerKey
export const isWeeklyRegimeTriggerKey = bound.isWeeklyRegimeTriggerKey
export const isDailyMacroTriggerKey = bound.isDailyMacroTriggerKey
export const automaticTriggerKeyRules = bound.automaticTriggerKeyRules
export const phaseForSignalTriggerKey = bound.phaseForSignalTriggerKey
export const analysisRunLineOf = bound.analysisRunLineOf
export type AnalysisTriggerSource = PlatformAnalysisTriggerSource
export type AnalysisRunLine = PlatformAnalysisRunLine

/** 模块闭集按产品契约收窄回旧类型（平台只回字符串模块段）。 */
/** 冻结入口认的触发来源：手动/盘口/日历/宏观每日等豁免键，或已登记的自动键规则。 */
export function isRegisteredTriggerKey(triggerKey: string): boolean {
  return isGateExempt(triggerKey) || automaticTriggerKeyRules.some(rule => rule.matches(triggerKey))
}

export function signalModuleOf(triggerKey: string): ModuleSignalModuleId | undefined {
  return bound.signalModuleOf(triggerKey) as ModuleSignalModuleId | undefined
}
