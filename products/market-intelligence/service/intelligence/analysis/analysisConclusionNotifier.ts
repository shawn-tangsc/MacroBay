/**
 * AI 分析结论推送（N12）出站层的产品绑定壳。
 *
 * 实现已迁入平台 `platform/ai/analysis-run/run/conclusionNotifier`：触发来源分类走能力 `triggerOrigin`
 * 钩子、可读名走能力 `readableNames` 钩子，通知事件 id 也从绑定注入（平台不写死产品事件键）。
 */
import {
  analysisPushDayOf as platformPushDayOf,
  createAnalysisConclusionNotifier as platformCreateAnalysisConclusionNotifier,
  type AnalysisConclusionNotice,
  type AnalysisConclusionNotifierDeps as PlatformNotifierDeps,
  type AnalysisConclusionPushOutcome
} from '@platform/ai/analysis-run/run/conclusionNotifier'
import { conclusionPushBindings } from './analysisConclusionPush'

export type { AnalysisConclusionNotice, AnalysisConclusionPushOutcome }
export const analysisPushDayOf = platformPushDayOf

export type AnalysisConclusionNotifierDeps = Omit<PlatformNotifierDeps, 'bindings'>

export function createAnalysisConclusionNotifier(deps: AnalysisConclusionNotifierDeps): (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome> {
  return platformCreateAnalysisConclusionNotifier({ ...deps, bindings: conclusionPushBindings })
}
