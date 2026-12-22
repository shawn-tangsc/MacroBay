/**
 * **PCE 物价指数的旧码 → 标准码**（用户 2026-12-22 报「PCE 什么数据都没有」）。
 *
 * 月率的四个规范码是 `US.PCE.SA.MOM` / `US.PCE.SA.YOY` / `US.CORE_PCE.SA.MOM` / `US.CORE_PCE.SA.YOY`。
 * 源侧最早建的是 `..._PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.*` 那套旧码，后来映射表把
 * 新旧 id 都指到旧码上，于是海外行情源的 PCE 观测始终落在旧码行，规范 PCE 行只剩官方排期与
 * 发布后补的 actual——读者看到的就是「只有发布时间」。
 *
 * 按季调判定的依据不是名字，是**逐期实际值**：旧码行的 actual 与官方季调值一致（2026-10
 * PCE 月率 0.3% = 季调 0.31750，核心 0.3% = 0.29252；9 月月率同样一致），不是未季调口径。
 * 所以这里把它们并回规范季调码；旧码仍在码表里，只不再承接这四支来源。
 */
export type PcePriceIndexCodePair = Readonly<{
  legacyMetricKey: string
  standardMetricKey: string
}>

export const pcePriceIndexCodePairs: readonly PcePriceIndexCodePair[] = Object.freeze([
  Object.freeze({
    legacyMetricKey: 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM',
    standardMetricKey: 'US.PCE.SA.MOM'
  }),
  Object.freeze({
    legacyMetricKey: 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.YOY',
    standardMetricKey: 'US.PCE.SA.YOY'
  }),
  Object.freeze({
    legacyMetricKey: 'US.CORE_PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM',
    standardMetricKey: 'US.CORE_PCE.SA.MOM'
  }),
  Object.freeze({
    legacyMetricKey: 'US.CORE_PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.YOY',
    standardMetricKey: 'US.CORE_PCE.SA.YOY'
  })
])

export function pcePriceIndexStandardCodeOf(legacyMetricKey: string): string | undefined {
  return pcePriceIndexCodePairs.find((pair) => pair.legacyMetricKey === legacyMetricKey)?.standardMetricKey
}
