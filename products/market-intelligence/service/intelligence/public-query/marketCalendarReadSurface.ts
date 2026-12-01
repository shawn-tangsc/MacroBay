import {
  isMarketCalendarFreshness,
  type MarketCalendarFreshness,
  type MarketCalendarPage
} from '../../../contracts/macro/marketCalendarQueryContracts'
import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'

/**
 * 0xRouter 日历的读面：一个月读者、一个新鲜度读者，**绑定一次**。
 *
 * 两者来自同一个运行时、在装配根同一点绑定，所以放在一起——门只有一扇。新鲜度是**转发**：
 * 天数与「最后一次成功」由日历运行时算（多来源里最旧的那个），这里不再算一遍。
 *
 * 两种失败都答 `unavailable`：从没绑过（装配缺口），以及绑了但抛错或返回合同不认的形状（运行期失败）。
 * 下游都只能读成「读不到」，**任何一条都不许变成「没有」**——那正是这个方法存在的原因。
 */
export type MarketCalendarBinding = Readonly<{
  queryMonth: (input: unknown) => MarketCalendarPage
  readCollectionFreshness?: () => Promise<unknown>
  /**
   * 交易日口径的事实（R47 §6）：确认过的休市日与半日市收盘时刻。**同步**读——日报装配在
   * 同一轮里要它，await 一次只会把「表不可用」变成「这一轮没有交易日口径」。
   * 没绑 / 那一年没拉到 → `undefined`，调用方据此走规则兜底并标 `basis='rule'`。
   */
  readUsEquityTradingDayClosures?: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
}>

export type MarketCalendarReadSurface = Readonly<{
  queryMonth: (input: unknown) => MarketCalendarPage
  bind: (query: MarketCalendarBinding | undefined) => void
  freshness: () => Promise<MarketCalendarFreshness>
  /** 未绑定或没有这个读者＝`undefined`（规则兜底），**不是**「没有休市日」。 */
  tradingDayClosures: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
}>

export function createMarketCalendarReadSurface(initial?: MarketCalendarBinding): MarketCalendarReadSurface {
  let binding = initial
  return {
    queryMonth: (input) => binding?.queryMonth(input) ?? ({ state: 'unavailable', failureCode: 'query-unavailable' }),
    bind(query) {
      binding = query
    },
    tradingDayClosures(years) {
      return binding?.readUsEquityTradingDayClosures?.(years)
    },
    async freshness() {
      const reader = binding?.readCollectionFreshness
      // ① 没有绑定，或绑定里没有这个读者：装配根从没把日历运行时交过来。
      if (!reader) return { state: 'unavailable' as const, failureCode: 'query-unavailable' as const }
      // ② 绑了但抛错、或返回合同不认的形状：与 ① 分开判，因为修法不同；读者看到的都是「读不到」。
      const asOf = new Date().toISOString()
      try {
        const value = await reader()
        if (isMarketCalendarFreshness(value)) return value
        // 形状不认：不是「没有数据」，是这条写入路径坏了——必须留下痕迹，否则事后只能靠猜。
        console.warn(`[macro-calendar] freshness() 返回的形状合同不认（路径 readCollectionFreshness，asOf=${asOf}）`)
      } catch (error) {
        console.warn(`[macro-calendar] freshness() 读取失败（路径 readCollectionFreshness，asOf=${asOf}）：`
          + `${error instanceof Error ? error.message : String(error)}`)
      }
      return { state: 'unavailable' as const, failureCode: 'query-unavailable' as const }
    }
  }
}
