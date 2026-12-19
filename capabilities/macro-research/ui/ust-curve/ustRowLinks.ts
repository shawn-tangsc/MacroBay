import type { UstRowId } from './ustCurveModel'

/**
 * 国债收益率表九行行名各自打开的行情页（用户 2026-11-27：「行情优先」）。
 *
 * 一处实现：表里渲染链接、用例断言目标地址，都读这里。组件里不许再写第二份 URL 字面量——换页面
 * 改一处就够了，漏一处读者点到的还是旧地址。
 *
 * 为什么是这两个站点：五个期限是**市场上在报的收益率**，落在 CNBC 的行情页；三条价差/分解是
 * **FRED 的派生序列**（T10Y2Y / T10Y3M / DFII10 / T10YIE），只有 FRED 有这条序列的原始页面。
 * 不是随便挑的聚合站：点过去要能看见读者在表里看到的那条数。
 *
 * `venueLabelKey` 是文案表里的键（相对 `…ustCurve.` 的那一段），两个站点两种语言都写原名。
 */
export type UstRowLink = Readonly<{ url: string; venueLabelKey: string }>

export const ustRowLinks: Readonly<Record<UstRowId, UstRowLink>> = Object.freeze({
  '3m': Object.freeze({ url: 'https://www.cnbc.com/quotes/US3M', venueLabelKey: 'venue.cnbc' }),
  '2y': Object.freeze({ url: 'https://www.cnbc.com/quotes/US2Y', venueLabelKey: 'venue.cnbc' }),
  '5y': Object.freeze({ url: 'https://www.cnbc.com/quotes/US5Y', venueLabelKey: 'venue.cnbc' }),
  '10y': Object.freeze({ url: 'https://www.cnbc.com/quotes/US10Y', venueLabelKey: 'venue.cnbc' }),
  '30y': Object.freeze({ url: 'https://www.cnbc.com/quotes/US30Y', venueLabelKey: 'venue.cnbc' }),
  '10y2y': Object.freeze({ url: 'https://fred.stlouisfed.org/series/T10Y2Y', venueLabelKey: 'venue.fred' }),
  '10y3m': Object.freeze({ url: 'https://fred.stlouisfed.org/series/T10Y3M', venueLabelKey: 'venue.fred' }),
  real: Object.freeze({ url: 'https://fred.stlouisfed.org/series/DFII10', venueLabelKey: 'venue.fred' }),
  breakeven: Object.freeze({ url: 'https://fred.stlouisfed.org/series/T10YIE', venueLabelKey: 'venue.fred' })
})