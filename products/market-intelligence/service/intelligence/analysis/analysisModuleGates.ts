import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import {
  intelligenceAnalysisHookContributions,
  type NewsSentimentEscalationRow,
  type NewsSentimentTriggerInput
} from '@capabilities/intelligence'
import {
  createPassThroughModuleGate,
  moduleGateForTrigger,
  type ModuleGate as PlatformModuleGate,
  type ModuleGateDecision
} from '@platform/ai/analysis-run/run/analysisModuleGates'
import { signalModuleOf } from '../analysis-runtime/analysisTriggerSourcePolicy'

/**
 * 产品侧绑定壳：模块闸通用分派在 `platform/ai/analysis-run/run/analysisModuleGates`；
 * 新闻闸不在这里复制阈值，直接调用 intelligence 能力交付的 `decideRun` 钩子，其余模块显式放行。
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

const decideNewsSentimentRun = intelligenceAnalysisHookContributions
  .find(contribution => contribution.capabilityId === 'intelligence' && contribution.analysisId === 'news-sentiment')
  ?.slots.decideRun
if (decideNewsSentimentRun === undefined) throw new Error('intelligence-news-decide-run-hook-missing')

const newsSentimentGate: ModuleGate = (input) => {
  const verdict = decideNewsSentimentRun({
    run: { triggerKey: input.triggerKey },
    now: input.asOf,
    timeZone: '',
    match: {
      capabilityId: 'intelligence',
      analysisKind: 'news-sentiment',
      analysisId: 'news-sentiment',
      moduleId: 'news-sentiment'
    },
    newsSentiment: input.newsSentiment,
    escalation: input.escalation,
    newsEnabledAt: input.newsEnabledAt,
    newsAsOf: input.asOf
  } as never)
  return verdict.kind === 'skip'
    ? Object.freeze({ decision: 'skipped' as const, reasonCode: verdict.reasonCode })
    : Object.freeze({ decision: 'queued' as const })
}

const passThrough = createPassThroughModuleGate<ModuleGateInput>()

export const analysisModuleGates = Object.freeze(Object.fromEntries(
  moduleSignalPolicy.modules.map(moduleId => [
    moduleId,
    moduleId === 'news-sentiment' ? newsSentimentGate : passThrough
  ])
)) as Readonly<Record<string, ModuleGate>>

export function moduleGateFor(triggerKey: string): ModuleGate | undefined {
  return moduleGateForTrigger(triggerKey, signalModuleOf, analysisModuleGates)
}
