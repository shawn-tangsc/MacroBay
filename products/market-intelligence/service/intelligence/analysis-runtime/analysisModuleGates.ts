import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import {
  type NewsSentimentEscalationRow,
  type NewsSentimentTriggerInput
} from '@capabilities/intelligence'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import {
  createAnalysisModuleGatesFromContributions,
  moduleGateForTrigger,
  type ModuleGate as PlatformModuleGate,
  type ModuleGateDecision
} from '@platform/ai/analysis-run/run/analysisModuleGates'
import { signalModuleOf } from '../analysis-runtime/analysisTriggerSourcePolicy'

/**
 * 模块闸的产品绑定壳：分派、pass-through 与 decideRun 槽位调用在平台
 * `run/analysisModuleGates`；这里只把能力投影、模块闭集与触发键→模块解析注入。
 */
export type ModuleGateInput = Readonly<{
  triggerKey: string
  asOf: string
  eventGroupId: string
  newsSentiment?: NewsSentimentTriggerInput | 'missing'
  escalation?: NewsSentimentEscalationRow
  newsEnabledAt?: string
}>

export type ModuleGate = PlatformModuleGate<ModuleGateInput>
export type { ModuleGateDecision }

export const analysisModuleGates = createAnalysisModuleGatesFromContributions<ModuleGateInput>({
  modules: moduleSignalPolicy.modules,
  contributions: capabilityAnalysisHookContributions
})

export function moduleGateFor(triggerKey: string): ModuleGate | undefined {
  return moduleGateForTrigger(triggerKey, signalModuleOf, analysisModuleGates)
}
