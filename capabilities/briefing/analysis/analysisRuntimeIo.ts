import { completeAnalysisCall } from '@platform/ai/analysis-run/run/callCompletion'
import type { AnalysisRunEngineIo } from '@platform/ai/analysis-run/run/engine'
import type { AnalysisIoStore } from '@platform/ai/analysis-run/store/ioStore'

/**
 * 编排器调用记录口（`mi_analysis_io`）的适配层：把 engine 的 `begin/complete/completeTransportError`
 * 接到存储层；从 `analysisRuntime.ts` 抽出来（文件体积门禁只减不增）。
 */
export function createAnalysisRuntimeIo(analysisIo: AnalysisIoStore | undefined): AnalysisRunEngineIo | undefined {
  if (analysisIo === undefined) return undefined
  return {
    begin: (input) => {
      const record = analysisIo.begin({
        analysisRunId: input.runId,
        callIndex: input.callIndex,
        callKind: input.callKind as never,
        prompt: [...input.prompt],
        modelProviderId: input.modelProviderId,
        modelId: input.modelId,
        timeoutMs: input.timeoutMs
      })
      return record === undefined ? undefined : { id: record.id }
    },
    complete: (input) => {
      completeAnalysisCall(analysisIo.complete, {
        id: input.id,
        ok: input.ok,
        callKind: input.callKind as never,
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        ...(input.ok ? { output: input.output } : { errorCode: input.errorCode })
      })
    },
    completeTransportError: (input) => {
      analysisIo.complete({
        id: input.id,
        outputStatus: 'transport-error',
        failureDetailCode: input.failureDetailCode
      })
    }
  }
}
