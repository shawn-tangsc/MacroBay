/**
 * 「发送到频道」的产品绑定壳（实现已迁入平台 `platform/ai/analysis-run/run/conclusionManualSend`）。
 * 触发来源分类/可读名走能力钩子，事件 id、署名角色（`sourceAgentIdOfRun`）由本文件注入。
 */
import {
  createAnalysisConclusionManualSend as platformCreateAnalysisConclusionManualSend,
  type AnalysisConclusionManualSendDeps as PlatformManualSendDeps,
  type AnalysisConclusionSend,
  type AnalysisConclusionSendChannel,
  type AnalysisConclusionSendDelivery,
  type AnalysisConclusionSendInput,
  type AnalysisConclusionSendReceipt
} from '@platform/ai/analysis-run/run/conclusionManualSend'
import { conclusionPushBindings } from './analysisConclusionPush'
import { sourceAgentIdOfRun } from '../service/intelligence/analysis-runtime/marketRuntimeLine'

export type {
  AnalysisConclusionSend,
  AnalysisConclusionSendChannel,
  AnalysisConclusionSendDelivery,
  AnalysisConclusionSendInput,
  AnalysisConclusionSendReceipt
}

export type AnalysisConclusionManualSendDeps = Omit<PlatformManualSendDeps, 'bindings'>

export function createAnalysisConclusionManualSend(deps: AnalysisConclusionManualSendDeps): AnalysisConclusionSend {
  return platformCreateAnalysisConclusionManualSend({
    ...deps,
    bindings: {
      ...conclusionPushBindings,
      sourceAgentIdOfRun: (run) => sourceAgentIdOfRun({ ...run, moduleId: run.moduleId as never })
    }
  })
}
