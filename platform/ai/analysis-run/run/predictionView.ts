import type { Prediction } from '../contracts/analysisOutput'

/**
 * 预测读口的服务端固定投影。
 *
 * 单列出来是为了让键集可被守卫：服务端多出一个键、渲染端精确键集判不合形状，
 * `sanitizeDetail` 就返回 undefined——整条详情读不出，读者只看到「读取失败」。
 */
export type PredictionView<TAsset extends string = string> = Readonly<Omit<Prediction<TAsset>, 'schemaVersion'>>

export function predictionView<TAsset extends string>(
  prediction: Readonly<Prediction<TAsset>>
): PredictionView<TAsset> {
  return {
    id: prediction.id,
    summaryId: prediction.summaryId,
    asset: prediction.asset,
    horizonStart: prediction.horizonStart,
    horizonEnd: prediction.horizonEnd,
    baseCase: prediction.baseCase,
    conditions: prediction.conditions,
    invalidation: prediction.invalidation,
    nextCatalyst: prediction.nextCatalyst,
    status: prediction.status,
    verificationDueAt: prediction.verificationDueAt,
    createdAt: prediction.createdAt
  }
}
