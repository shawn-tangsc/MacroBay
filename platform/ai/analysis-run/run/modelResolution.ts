import type { AnalysisRun } from '../contracts/analysisRun'
import { analysisModelResolutionPolicy } from './invocationPolicy'
import { analysisModelRejectionOf, hostOfBaseUrl } from './localModelGuard'

export type AnalysisModelRef = Readonly<{ providerId: string; modelId: string }>

export async function resolveModelForRun(
  deps: Readonly<{ resolveAnalysisModel?: () => Promise<AnalysisModelRef | null> }>,
  runRecord: Pick<AnalysisRun, 'modelProviderId' | 'modelId'>
): Promise<AnalysisModelRef | null> {
  if (runRecord.modelProviderId && runRecord.modelId) {
    return { providerId: runRecord.modelProviderId, modelId: runRecord.modelId }
  }
  if (!deps.resolveAnalysisModel) return null
  for (let attempt = 1; attempt <= analysisModelResolutionPolicy.attempts; attempt += 1) {
    try {
      const resolved = await deps.resolveAnalysisModel()
      if (resolved?.providerId && resolved.modelId) return resolved
    } catch {
      // 读设置失败与「还没选」一样都再问一次；两次都拿不到就判未就绪。
    }
    if (attempt < analysisModelResolutionPolicy.attempts) {
      await new Promise<void>(resolve => setTimeout(resolve, analysisModelResolutionPolicy.retryDelayMs))
    }
  }
  return null
}

export type AnalysisModelGate =
  | Readonly<{ state: 'proceed'; model: AnalysisModelRef | null }>
  | Readonly<{ state: 'refused'; code: string; detail?: string }>

export async function resolveModelForRunGate(
  deps: Readonly<{
    resolveAnalysisModel?: () => Promise<AnalysisModelRef | null>
    providerBaseUrlOf?: (providerId: string) => string | undefined
  }>,
  runRecord: Pick<AnalysisRun, 'modelProviderId' | 'modelId'>
): Promise<AnalysisModelGate> {
  const model = await resolveModelForRun(deps, runRecord)
  if (model === null) return deps.resolveAnalysisModel ? { state: 'refused', code: 'analysis-provider-not-ready', detail: 'model-not-selected' } : { state: 'proceed', model: null }
  const baseUrl = deps.providerBaseUrlOf?.(model.providerId)
  const rejection = analysisModelRejectionOf({ providerId: model.providerId, ...(baseUrl === undefined ? {} : { baseUrl }) })
  if (rejection !== undefined) {
    const host = hostOfBaseUrl(baseUrl)
    console.warn(JSON.stringify({
      marker: 'ANALYSIS_LOCAL_MODEL_REFUSED', providerId: model.providerId, modelId: model.modelId,
      ...(host === undefined ? {} : { host }), reasonCode: rejection
    }))
    return { state: 'refused', code: rejection, detail: `provider=${model.providerId}${host === undefined ? '' : ` host=${host}`}` }
  }
  return { state: 'proceed', model }
}
