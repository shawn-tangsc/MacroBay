import type { MarketCalendarClient } from '../../shared/ipc/marketCalendarClient'
import { readMarketCalendarMonth, type MarketCalendarMonthRead } from './readMarketCalendarMonth'

/**
 * 同一个月的日历读**只发一次**。
 *
 * 卡片（`useCalendarCardData`）与抽屉（`useCalendarMonthReleases`）要的是同一份月页：
 * 事件、来源状态、休市三态、期权到期规模。以前两条路各自 `readMarketCalendarMonth`，
 * 同一个 `(month, locale, asOf)` 在一个界面上打两次 IPC——慢一倍，而且两份结果可能来自
 * 不同的秒（卡片已经换了，抽屉还停在上一份）。
 *
 * 去重只在**在途**：同 key 的第二次调用拿同一个 promise，落地后立刻放掉。所以
 * - 「同一个月开两个表面」→ 一次读；
 * - 「翻到别的月、手动刷新、换 asOf」→ 照旧真读（缓存结果会把刚更新的数僵在里面）。
 *
 * 键必须带上 `locale` 与 `asOf`：同一页在英文界面、另一个快照时刻是**另一份**数据，
 * 只按 month 去重会把中文名字发给英文界面。
 */
const inFlight = new Map<string, Promise<MarketCalendarMonthRead | null>>()

const keyOf = (key: MonthReadKey): string => `${key.month}|${key.locale}|${key.asOf}`

export type MonthReadKey = Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>

export function readMonthOnce(
  client: Pick<MarketCalendarClient, 'queryMonth'>,
  key: MonthReadKey
): Promise<MarketCalendarMonthRead | null> {
  const id = keyOf(key)
  const pending = inFlight.get(id)
  if (pending !== undefined) return pending
  // 落地（成功或失败）就放掉：失败也要放，否则一次读不到会让这个月永远拿同一个失败。
  const started = readMarketCalendarMonth(client, key).finally(() => { inFlight.delete(id) })
  inFlight.set(id, started)
  return started
}

/** 用例用：别让上一个用例的在途请求串到下一个。 */
export function resetMonthReadOnce(): void {
  inFlight.clear()
}
