import type { AnalysisPhase } from '@platform/ai/analysis-run/contracts/analysisRun'
import { analysisSessionSlots, triggerKeyForSlot, type AnalysisSessionSlot } from './sessionSlots'

/**
 * 触发键的公共形状与拼法（S 组）：能力自己的前缀/规则名留在各能力，公共判定放这里。
 */
export const analysisTriggerSourcePolicy = Object.freeze({
  version: 'marketAnalysisTriggerSourcePolicy.v2',
  /** 日历触发这条线的判据名，平台/能力都只读这一处。 */
  calendarTriggerCondition: 'high-importance-content-change' as const,
  /**
   * 闸门判的精确键：三个盘口场次仍按各自配额判，不因是定时触发就直接跳过。
   */
  gateEligibleTriggerKeys: ['calendar.refresh', ...analysisSessionSlots.map(triggerKeyForSlot)] as readonly string[],
  /** `signal.<moduleId>.<ruleId>`，两段 kebab token，恰好三段。 */
  signalTriggerKeyPattern: /^signal\.[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
  gateExemptTriggerKeys: ['manual.refresh', 'manual.initial', 'news.manual'] as readonly string[],
})

/** 是不是信号键（只判键形，不判模块闭集）。 */
export function isSignalTriggerKey(triggerKey: string): boolean {
  return analysisTriggerSourcePolicy.signalTriggerKeyPattern.test(triggerKey)
}

/** A human asked for this run: no significance, interval or budget limit applies. */
export function isGateExempt(triggerKey: string): boolean {
  return analysisTriggerSourcePolicy.gateExemptTriggerKeys.includes(triggerKey)
}

/** Only the data-driven sources are judged by the gate; everything else passes through. */
export function isGateEligible(triggerKey: string): boolean {
  return isSignalTriggerKey(triggerKey) || analysisTriggerSourcePolicy.gateEligibleTriggerKeys.includes(triggerKey)
}

export type AnalysisTriggerSource = 'calendar-refresh' | 'session-slot' | 'manual'

export const analysisTriggerSources: readonly AnalysisTriggerSource[] = ['calendar-refresh', 'session-slot', 'manual']

export function resolveTriggerKey(
  source: AnalysisTriggerSource,
  mode: 'initial' | 'refresh',
  slot?: AnalysisSessionSlot
): string {
  if (source === 'calendar-refresh') return 'calendar.refresh'
  if (source === 'session-slot') {
    if (!slot) throw new Error('analysis-invalid-request')
    return triggerKeyForSlot(slot)
  }
  return mode === 'refresh' ? 'manual.refresh' : 'manual.initial'
}

/** Phase for a trigger key the gate judges; gate-eligible keys are corrections to an existing read. */
export function phaseForNewTriggerKey(triggerKey: string): AnalysisPhase {
  return isGateEligible(triggerKey) ? 'correction' : 'initial'
}
