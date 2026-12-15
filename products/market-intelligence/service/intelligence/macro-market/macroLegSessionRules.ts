/**
 * 两条宏观腿（美元指数、黄金）的**场次事实**：这条腿的市场什么时刻真的在产生新成交。
 *
 * 为什么需要这份数据（用户 2026-12-13 拍板「按行业标准」，B 案；架构师同天签形状）：
 * 周末美元与黄金没有新成交，最后一条读数停在周五收盘。旧实现把「市场关了」当成「我们没读到」，
 * 于是整拍落进 `legs-missing`、一整天判不出。修法是识别休市，但识别必须**有据**：只有一份说得出
 * 出处的场次表能判休市，拿「数据旧了几个小时」去猜就是把两件事混成一个判据。
 *
 * 两条腿在这份表里共用同一个纽约 24/5 骨架，因为本产品读的两条腿都是现货口径：
 *
 * - `gold`：RealMarketAPI 的现货金 `XAUUSD`（`realMarketApiPolicy.symbols`），改到这里之前是
 *   Twelve Data 的 `XAU/USD`。现货金 24/5：周日 18:00 纽约开、周五 17:00 纽约收，每天
 *   17:00–18:00 休一小时。
 * - `dxy`：优先 RealMarketAPI 的 `DXY`（ICE 美元指数），兜底十二数据六货币合成篮子
 *   （`macroMarketSnapshotPublicPolicy.dollarIndexPreference`）。两条候选都是**现货汇率口径**，
 *   同一个 24/5 骨架。
 *
 * 依据（都读过原文，不是印象）：
 *
 * 1. ICE 美元指数期货合约规格：周日晚 6:00 PM ET 开市（盘前 5:30 PM），「21 hours a day」，
 *    即每天 17:00–20:00 ET 休市三小时。
 *    <https://www.ice.com/publicdocs/ICE_USDX_Chinese.pdf>、<https://uat2.ice.com/api/productguide/spec/194/pdf>
 *    ⚠️ 那三小时是**DX 期货合约**的时段，不是本产品存的指数价。本产品的两条 DXY 候选都不是 DX
 *    合约：现货指数与现货篮子都跟着现货汇率走 23 小时。若将来接的是 DX 合约行情，必须给它单独
 *    一行规则（窗口不同），不能沿用这一行。
 * 2. CME Globex 黄金：周日–周五 6:00 p.m.–5:00 p.m. ET，每天 5:00 p.m. 起休 60 分钟。
 *    <https://www.cmegroup.cn/gold/>
 * 3. 现货金 24/5 与每天 17:00–18:00 ET 的休市：
 *    <https://www.moneymetals.com/price/how-often-does-gold-price-change>
 * 4. 本机真库 `macro-market.sqlite` 的 `macro_market_points` 里 `xau-usd` 的 5 分钟 bar，按纽约
 *    本地时间还原：周日第一根落在 18:00，周五最后一根是 16:55，12-08/12-09/12-10 每天都有
 *    17:00–18:00 的空洞。场次表与真实落库的节拍逐点对齐——这是同一件事的两种证据，不是两次猜测。
 *
 * 假日**不在这里列**：`holidaysFollow: 'trading-day-calendar'` 表示跟着
 * `macro-calendar/tradingDayCalendar` 的交易日表走，不另开假日表、不新增数据源。已知两处与
 * 交易所真实盘口可能不同（耶稣受难日、假日盘前盘后），解析器对这类它证不了的时刻返回 `unknown`
 * 而不是替交易所下结论，详见 `macroLegSessionCalendar.ts` 的 `dayOpenness`。
 */

export type LegSessionWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/**
 * 一周里的一段开市窗口，时刻是 **venue 自己的墙钟分钟数**（含起点、不含终点，`1440` 表示当天结束）。
 *
 * 必须是 venue 当地分钟，不许写 UTC 分钟：外汇与黄金都跟纽约走，写死 UTC 会在夏令时前后各偏一小时，
 * 闭市判定每天错两次（2026-03-08、2026-11-01 各一次）。
 */
export type LegSessionWindow = Readonly<{
  weekday: LegSessionWeekday
  startMinute: number
  endMinute: number
}>

/** 架构师 2026-12-13 签的形状，逐字：腿、venue 时区、周内窗口、假日跟随哪张表。 */
export type LegSessionRule = Readonly<{
  leg: 'dxy' | 'gold'
  /** venue 自己的 IANA 时区。 */
  timezone: string
  weeklyWindows: readonly LegSessionWindow[]
  holidaysFollow: 'trading-day-calendar'
}>

const MINUTES_PER_DAY = 24 * 60
const NEW_YORK = 'America/New_York'

function windowOf(weekday: LegSessionWeekday, startMinute: number, endMinute: number): LegSessionWindow {
  return Object.freeze({ weekday, startMinute, endMinute })
}

/**
 * 纽约 24/5 现货盘：周日晚 18:00 开，周五 17:00 收，工作日 17:00–18:00 每天休一小时。
 *
 * 周日 [18:00, 24:00) 与周一 [00:00, 17:00) 在午夜衔接，所以周日夜里到周一下午是连续的一场；
 * 周五 [17:00, 24:00)、周六全天、周日白天都在窗口之外——那正是「本来就没有新成交」的时段。
 */
const nySpotTradingWeek: readonly LegSessionWindow[] = Object.freeze([
  windowOf(0, 18 * 60, MINUTES_PER_DAY),
  windowOf(1, 0, 17 * 60), windowOf(1, 18 * 60, MINUTES_PER_DAY),
  windowOf(2, 0, 17 * 60), windowOf(2, 18 * 60, MINUTES_PER_DAY),
  windowOf(3, 0, 17 * 60), windowOf(3, 18 * 60, MINUTES_PER_DAY),
  windowOf(4, 0, 17 * 60), windowOf(4, 18 * 60, MINUTES_PER_DAY),
  windowOf(5, 0, 17 * 60)
])

/**
 * 每条腿一行。两条腿现在共用同一个周内骨架——**共用的是同一个不可变数组，不是两份抄写**，
 * 免得改一处忘一处；哪条腿将来换了口径就给它自己的一行，别去改对方的窗口。
 */
export const macroLegSessionRules: readonly LegSessionRule[] = Object.freeze([
  Object.freeze({ leg: 'dxy', timezone: NEW_YORK, weeklyWindows: nySpotTradingWeek, holidaysFollow: 'trading-day-calendar' }),
  Object.freeze({ leg: 'gold', timezone: NEW_YORK, weeklyWindows: nySpotTradingWeek, holidaysFollow: 'trading-day-calendar' })
])
