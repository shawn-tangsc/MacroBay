import {
  eventTypeNameByCode,
  nameByMetricKey,
  nameForMetricKey,
  registeredSourceIdentityName
} from './marketCalendarCodeNames'
import { isDecisionEventMetricKey } from './marketCalendarTierVisibility'

/**
 * **标准表行的标题（按 locale）**（用户 2026-11-20）：原来装配处写死 `zhShort`，界面切英文后
 * 数据侧仍给中文。码表每条都有 `enShort`，取它即可；**返回值 `undefined` 表示「名表里没有」**，
 * 由适配器的回退链接手（英文不许出中文原文名）。
 *
 * 导出成具名函数只为一个理由：**让用例直接调它**，而不是在测试里复刻一遍规则——
 * 复刻的规则一旦和线上分叉，用例仍然全绿（今晚已经出现过这种「代码对了没人守」）。
 */
export function resolveStandardRowTitle(
  row: Readonly<{ metricKey: string; seriesId?: string }>,
  locale: 'zh' | 'en',
  tables: Readonly<{
    metric: typeof nameByMetricKey
    event: typeof eventTypeNameByCode
    /** 源内身份的登记表（第三档，默认用唯一登记处）；参数是**源的稳定指标 id**。 */
    identity?: (seriesId: string | undefined) => Readonly<{ zh: string; en: string }> | undefined
  }> = { metric: nameByMetricKey, event: eventTypeNameByCode, identity: registeredSourceIdentityName }
): string | undefined {
  /**
   * **决议类事件的码形**（`US.FOMC.<日期>`）用 `evt.fomc` 那个名字：官方 Fed 的议息行落库时是
   * 源内身份，码里带日期，名表里没有「码 + 日期」这一条——不回落到这里，格子里会显示一串码，
   * 读者看不到「这天有议息」。判据只有一处（`isDecisionEventMetricKey`），这里只做取名。
   */
  const decisionCode = isDecisionEventMetricKey(row.metricKey)
    && tables.metric[row.metricKey] === undefined && tables.event[row.metricKey] === undefined
    ? 'evt.fomc' : undefined
  const decisionName = decisionCode === undefined ? undefined : (tables.metric[decisionCode] ?? tables.event[decisionCode])
  const metric = decisionCode === undefined ? tables.metric[row.metricKey] : decisionName
  if (metric !== undefined) return locale === 'en' ? metric.enShort : metric.zhShort
  const event = tables.event[row.metricKey]
  if (event !== undefined) return locale === 'en' ? event.enShort : event.zhShort
  /**
   * **码表另一份：按国家建的那 616 条**（2026-12-06 实查）。
   *
   * `nameByMetricKey` 只有手写的 189 个美国码；CN/JP/SG/GB/DE 这些码的名字在
   * `marketCalendarCountryCodeTable.json` 里（真库 616 条），而这里以前只查手写表，
   * 于是「中国外汇储备」这类行拿到的是码本身，播报上就成了「未命名指标」。
   * `nameForMetricKey` 是既有取名入口（先码表、再手写表、最后族名+测度），**不新写一套规则**。
   */
  const named = nameForMetricKey(row.metricKey)
  if (named !== undefined) return locale === 'en' ? named.enShort : named.zhShort
  /**
   * **第三档：登记过的源内身份**（没有指标码的数组身份行）。
   *
   * 键是**源的稳定指标 id**（`series_id`），不是身份第一段：第一段每次发布都换一个，
   * 拿它查登记永远落空（真库 1943 行对应 1544 个第一段）。这张表原来还只有「事件清单」页在用，
   * 日历月视图根本不查——同一行在两处两个名字。判据只问「这一条登记了没有」：登记了用我们
   * 起的名；没登记返回 `undefined`，由适配器回退源原文名（**绝不拿源原文冒充「我们起的名字」**）。
   */
  const identity = (tables.identity ?? registeredSourceIdentityName)(row.seriesId)
  if (identity !== undefined) return locale === 'en' ? identity.en : identity.zh
  return undefined
}
