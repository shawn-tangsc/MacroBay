/**
 * 预测读口（`predictionsOfConclusion`）投给渲染层的键表。
 *
 * 这一路原来是服务端 `Pick<Prediction, …>` 与渲染端 `sanitizePredictions` 各写一份十二键的清单。
 * 服务端哪天给预测多加一个字段（或漏掉一个），客户端精确键集就判不合形状，`sanitizeDetail`
 * 返回 undefined——**整条详情读不出**，而报错里只会说「读不到」。因此键表收成一份，服务端投影
 * 与渲染端校验都读它；键集来源是契约类型本身，类型上加字段而这里没跟上是 `tsc` 红。
 *
 * 为什么去掉 `schemaVersion`：服务端从第一版起就不把它投给读者（存储事务字段，渲染端用不上），
 * 所以投影键集是 `Omit<Prediction, 'schemaVersion'>`，不是整个 `Prediction`。
 */
import type { Prediction } from '../contracts/analysisOutput'

export type PredictionView = Omit<Prediction, 'schemaVersion'>

const PREDICTION_VIEW_KEY_COVERAGE: Readonly<Record<keyof PredictionView, true>> = {
  id: true,
  summaryId: true,
  asset: true,
  horizonStart: true,
  horizonEnd: true,
  baseCase: true,
  conditions: true,
  invalidation: true,
  nextCatalyst: true,
  status: true,
  verificationDueAt: true,
  createdAt: true
}

/** 预测投影必然会出现的键（顺序即上面声明顺序）。 */
export const marketAnalysisPredictionViewFields: readonly string[] = Object.freeze(
  Object.keys(PREDICTION_VIEW_KEY_COVERAGE)
)
