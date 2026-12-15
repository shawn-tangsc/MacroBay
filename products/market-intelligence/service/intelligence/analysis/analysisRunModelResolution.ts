import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import { analysisModelResolutionPolicy } from './analysisInvocationPolicy'
import { analysisModelRejectionOf, hostOfBaseUrl } from './analysisLocalModelGuard'

/**
 * 这次运行要调哪个模型——**在调用之前**定下来。
 *
 * 运行行自己的快照优先；没带模型的运行（冷启动恢复补排的旧行）才去问读者在设置里选的那个，
 * 有界重试一次。返回 `null` 表示「什么都拿不到」：调用方**不许**因此退回平台默认供应商——那会把
 * 读者没选的供应商叫起来，而且失败行里留不下「用的是谁」（本机实证是 Silicon 401）。
 *
 * 单独成一处，是因为它只依赖一个 resolver 与一条重试策略，和「怎么跑一次分析」没有关系；
 * 留在编排器里，那一段是整份文件里唯一可以整块拿走而不牵动任何局部变量的部分。
 */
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
      // 读设置失败与「还没选」一样都再问一次；两次都拿不到就判未就绪，不拿默认供应商顶上。
    }
    if (attempt < analysisModelResolutionPolicy.attempts) {
      await new Promise<void>(resolve => setTimeout(resolve, analysisModelResolutionPolicy.retryDelayMs))
    }
  }
  return null
}

/**
 * 「调用前必须有模型」这一段的完整判定：解析 + 允许不允许。
 *
 * 抽成一处是因为它现在有两个出口而不是一个：**解析不出来**（读者没选）与**解析出来了但不许用**
 * （本地/内网模型，用户 2026-12-08）。两个出口在编排器里各写一遍分支，就会慢慢长出两套说法；
 * 这里一次说清，编排器只读结果。
 */
export type AnalysisModelGate =
  | Readonly<{ state: 'proceed'; model: AnalysisModelRef | null }>
  | Readonly<{ state: 'refused'; code: string; detail?: string }>

export async function resolveModelForRunGate(
  deps: Readonly<{
    resolveAnalysisModel?: () => Promise<AnalysisModelRef | null>
    /** 供应商的地址：有就读出来判断内网，没有就只按供应商分类判（产品侧目前没有这个读口）。 */
    providerBaseUrlOf?: (providerId: string) => string | undefined
  }>,
  runRecord: Pick<AnalysisRun, 'modelProviderId' | 'modelId'>
): Promise<AnalysisModelGate> {
  const model = await resolveModelForRun(deps, runRecord)
  // 解析不出来：产品装配下就是失败（读者没选模型）；headless 保留「按平台默认调用」的旧缺省。
  if (model === null) return deps.resolveAnalysisModel ? { state: 'refused', code: 'analysis-provider-not-ready', detail: 'model-not-selected' } : { state: 'proceed', model: null }
  // 解析出来了，但**不许用**：本地/内网模型只配做评分与翻译，不能跑解读（用户 2026-12-08）。
  const baseUrl = deps.providerBaseUrlOf?.(model.providerId)
  const rejection = analysisModelRejectionOf({ providerId: model.providerId, ...(baseUrl === undefined ? {} : { baseUrl }) })
  if (rejection !== undefined) {
    const host = hostOfBaseUrl(baseUrl)
    console.warn(JSON.stringify({
      marker: 'MI_ANALYSIS_LOCAL_MODEL_REFUSED', providerId: model.providerId, modelId: model.modelId,
      ...(host === undefined ? {} : { host }), reasonCode: rejection
    }))
    return { state: 'refused', code: rejection, detail: `provider=${model.providerId}${host === undefined ? '' : ` host=${host}`}` }
  }
  return { state: 'proceed', model }
}
