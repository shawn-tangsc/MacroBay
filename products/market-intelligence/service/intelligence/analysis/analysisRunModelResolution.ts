import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import { analysisModelResolutionPolicy } from './analysisInvocationPolicy'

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
