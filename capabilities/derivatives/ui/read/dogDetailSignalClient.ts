import type { ModuleSignalAnalysisRead } from '@capabilities/shared-contracts'
import { ANALYSIS_RUN_IPC_METHODS } from '@platform/ai/analysis-run/contracts/analysisRunIpcMethods'
import { toDisplayRead } from '@platform/ai/analysis-run/read/moduleSignalClient'
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

/**
 * 戌狗详情页「强平判定」那一格要的 signal 读取（很薄的一层适配）。
 *
 * 走已登记的 `intelligence.queryModuleSignalRead`（`invokeRegisteredMethod` 按生成的
 * method → productId 表路由，能力包不写产品 id），不新增 IPC。形状校验复用平台读口那一个
 * `toDisplayRead`，读不到与「没有命中」分开。
 */
export const dogDetailSignalClient = Object.freeze({
  async query(input: Readonly<{ asOf: string }>): Promise<ModuleSignalAnalysisRead> {
    const asOf = input.asOf
    if (typeof asOf !== 'string') return { state: 'unavailable', failureCode: 'invalid-as-of' }
    const parsed = Date.parse(asOf)
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== asOf) {
      return { state: 'unavailable', failureCode: 'invalid-as-of' }
    }
    try {
      const value = await invokeRegisteredMethod(ANALYSIS_RUN_IPC_METHODS.queryModuleSignalRead, { asOf })
      return toDisplayRead(value)
    } catch {
      return { state: 'unavailable', failureCode: 'query-failed' }
    }
  }
})
