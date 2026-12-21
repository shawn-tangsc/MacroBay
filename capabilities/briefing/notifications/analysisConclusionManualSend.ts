/**
 * 「发送到频道」的绑定：实现与去重/提交机制在平台 `platform/ai/analysis-run/run/conclusionManualSend`。
 * 触发来源分类/可读名/事件 id 走 `conclusionPushBindings`；署名角色 `sourceAgentIdOfRun` 由调用方
 * （产品装配）传入，能力不 import 产品。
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

export type {
  AnalysisConclusionSend,
  AnalysisConclusionSendChannel,
  AnalysisConclusionSendDelivery,
  AnalysisConclusionSendInput,
  AnalysisConclusionSendReceipt
}

export type AnalysisConclusionManualSendDeps = Omit<PlatformManualSendDeps, 'bindings'> & Readonly<{
  /** 这次运行是谁署的名（产品装配注入；取不到就不传）。 */
  sourceAgentIdOfRun: PlatformManualSendDeps['bindings']['sourceAgentIdOfRun']
}>

export function createAnalysisConclusionManualSend(deps: AnalysisConclusionManualSendDeps): AnalysisConclusionSend {
  const { sourceAgentIdOfRun, ...rest } = deps
  return platformCreateAnalysisConclusionManualSend({
    ...rest,
    bindings: {
      ...conclusionPushBindings,
      sourceAgentIdOfRun
    }
  })
}
