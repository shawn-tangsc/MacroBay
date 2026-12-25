/**
 * 辰龙事件交易扩展范围（用户 2026-12-26 定）：在一级 12 码 + FOMC 之外，只纳入实测有 BTC 反应的重点二级发布。
 *
 * 不进这里的二级：住房、初请、贸易差额、个人收入/支出、建筑支出等。资格只有一个入口，
 * 资格判定用本表；其它消费者仍按原来的「一级 12 码 + FOMC」口径。
 */
export const EVENT_TRADE_EXTENDED_TIER2_METRIC_KEYS = Object.freeze([
  'US.ISM_MANUFACTURING.SA.LEVEL',
  'US.ISM_SERVICES.SA.LEVEL',
  'US.RETAIL_SALES.SA.MOM',
  'US.GDP.SA.ANNUALIZED_QOQ',
  'US.PPI.NSA.YOY',
  'US.MICHIGAN_SENTIMENT.NONE.LEVEL',
  'US.CONFERENCE_BOARD_CONFIDENCE.NONE.LEVEL',
  'US.JOLTS_OPENINGS.SA.COUNT',
  'US.DURABLE_GOODS_ORDERS.SA.MOM'
] as const)

const EVENT_TRADE_EXTENDED_TIER2_SET: ReadonlySet<string> = new Set(EVENT_TRADE_EXTENDED_TIER2_METRIC_KEYS)

/** 这条测度码是否属于辰龙事件交易扩展的重点二级。 */
export function isEventTradeExtendedReleaseMetricKey(metricKey: string): boolean {
  return EVENT_TRADE_EXTENDED_TIER2_SET.has(metricKey)
}
