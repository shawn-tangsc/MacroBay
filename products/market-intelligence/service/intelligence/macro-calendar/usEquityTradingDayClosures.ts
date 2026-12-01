/**
 * 交易日判定的**事实优先**输入（R47 §6.1/§6.2）：交易所确认过的休市日与半日市收盘时刻。
 *
 * 形状单独一个文件，是为了让「读表」和「算交易日」两边都依赖它、彼此不依赖：
 * `calendarDayNotesStore` 产出它，`tradingDayCalendar` 消费它。键是**交易所当地日历日**，
 * 与交易日模块的 civil-date 口径一致。
 *
 * `undefined` ＝「这一年没有可用的表」，调用方必须让 `basis` 说成 `'rule'`——规则兜底是近似，
 * 不许冒充源给的事实。
 */
export type UsEquityTradingDayClosures = Readonly<{
  /** 确认过的全天休市日。 */
  closed: ReadonlySet<string>
  /** 半日市：当地收盘时刻 `HH:MM`。早收日**仍是交易日**。 */
  earlyClose: ReadonlyMap<string, string>
  /**
   * 这一天为什么休市／为什么早收：**源给的假日名，原样不翻译**。
   *
   * 两个口径都存在时**联邦名优先**，交易所名只在联邦名缺席时用（用户 2026-11-28 定的名字规则：
   * 耶稣受难日只有交易所那一路有名字，这一天以前只能写「休市」）。键是交易所当地日历日。
   * 没有名字的日子不出现——`undefined` 是「源没给」，不是空串。
   */
  names?: ReadonlyMap<string, string>
  /**
   * 延后开市的日子（交易所当地日历日）：开市推迟，但**仍是交易日**。
   *
   * 源没给开市时刻时只有这一天本身：印不印具体时刻由呈现侧决定，数据层不替它编。
   */
  lateOpen?: ReadonlySet<string>
}>

/** 这次判定用的是源给的表还是规则兜底。**唯一一处**，装配处据此记诊断。 */
export function tradingDayBasis(closures: UsEquityTradingDayClosures | undefined): 'source' | 'rule' {
  return closures === undefined ? 'rule' : 'source'
}
