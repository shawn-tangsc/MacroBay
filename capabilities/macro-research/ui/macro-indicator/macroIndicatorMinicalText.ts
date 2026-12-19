/**
 * 月格（迷你日历）那一组文案：图例、描边读屏句、角标、名字位的到期写法、翻月工具。
 *
 * 从 `macroIndicatorDrawerText` 搬出来（2026-12-01）：那一支文件顶在 500 行体积门禁上，
 * 每加一个格子上的词就被门禁顶回来。这里只放文案，没有逻辑——两处语言的形状必须逐字一致
 * （中文这份的键就是英文那份的键，缺一个会在类型上直接炸）。
 */
export const minicalTextZh = {
  minicalMonth: '{year} 年 {month} 月',
  minicalTitle: '发布日历',
  /**
   * 图例多两格（界面设计 2026-11-26 定稿）：红框＝节假日、下缘橘条＝一级指标发布、上缘蓝条＝重要到期。
   * 橘条只表示一级指标发布；到期那条复用 `minicalMarks.expiry`——那个词写的是「重要到期」
   * （用户 2026-11-26）：蓝条只有过门槛的到期才点，词不改会被读成「这个月没有到期」。
   */
  minicalLegend: { done: '已发布', todo: '待发布', today: '今天', holiday: '节假日', bar: '一级指标', structure: '市场结构日' },
  /** 描边与橘条读屏听不到：每格补一句视觉隐藏文本，跟着日期的可访问名一起读。 */
  minicalMarks: { tierOne: '一级指标发布', expiry: '重要到期' },
  /**
   * 重要到期在格子名字位里的写法（用户 2026-12-01）：季度末那次必须带主体——他问「什么东西的
   * 季度大到期」，答案是我们自己的加密期权（BTC/ETH、仅 Deribit）。月格宽度紧，短写成
   * 「期权季度大到期」；主体、场所与名义规模由当日列表和详情写全。
   */
  minicalExpiryName: { monthly: '期权到期', quarterly: '期权季度大到期' },
  minicalTools: { prev: '上一个月', next: '下一个月', back: '回到本月', refresh: '刷新市场日历', configure: '配置日历', refreshing: '正在刷新…', refreshed: '已刷新',
    // 手动触发丑牛播报（用户 2026-12-04）：按钮不带生肖——徽记在手机那条消息里才有意义。
    pushUpcoming: '未来 24 小时发到手机', pushUpcomingSending: '正在发到手机…',
    pushUpcomingSent: '已发到{channel}，收到了。', pushUpcomingEmpty: '接下来 24 小时没有要关注的发布。',
    pushUpcomingFailed: '没发出去：{reason}。',
    pushUpcomingCalendarUnreadable: '这次读不到日历，稍后再试。' },
  minicalNoData: '暂无日程数据',
  /** 角标：数的是「格子里没显示出来的条数」，不是「重要条数」——所以是 +N，不是「N 条重要」。 */
  minicalMore: '+{count}',
  minicalMoreAria: '还有 {count} 条未显示'
} as const

export const minicalTextEn = {
  minicalMonth: '{month}/{year}',
  minicalTitle: 'Release calendar',
  minicalLegend: { done: 'Published', todo: 'Scheduled', today: 'Today', holiday: 'Holiday', bar: 'Tier 1', structure: 'Market structure' },
  minicalMarks: { tierOne: 'Tier 1 release', expiry: 'Major expiry' },
  minicalExpiryName: { monthly: 'Options expiry', quarterly: 'Quarterly options expiry' },
  minicalTools: { prev: 'Previous month', next: 'Next month', back: 'This month', refresh: 'Refresh market calendar', configure: 'Configure calendar', refreshing: 'Refreshing…', refreshed: 'Refreshed',
    pushUpcoming: 'Next 24h to phone', pushUpcomingSending: 'Sending to phone…',
    pushUpcomingSent: 'Sent to {channel}: received.', pushUpcomingEmpty: 'Nothing to watch in the next 24 hours.',
    pushUpcomingFailed: 'Not sent: {reason}.',
    pushUpcomingCalendarUnreadable: 'The calendar could not be read this time. Try again later.' },
  minicalNoData: 'No calendar data yet',
  minicalMore: '+{count}',
  minicalMoreAria: '{count} more not shown'
} as const