import type { MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { optionsExpiryDayCopy, optionsExpiryEventKey } from './optionsExpiryDayCopy'

/**
 * 这一天的期权到期条目（R46 §5/§6）：**只读月页那一次读的结果**，不另查一次。
 *
 * **日键用这条事件自己的 UTC 日，不用读者选中的本地日**：条目的 `day` 是到期那一刻的 UTC 日
 * （08:00Z），而 `selectedDay` 是**读者时区**的日。西半球（`America/Anchorage`，UTC−9）下
 * `2026-12-25T08:00Z` 是本地 `12-24 23:00`——抽屉在 12-24 列着这条事件、却拿 `12-24` 去比条目的
 * `12-25`，数字位整条消失，而卡片（按 UTC 日取）还显示着它。
 *
 * 所以这里取事件自己的 `scheduledAt` 的 UTC 日，与卡片 `entry.date` 同一把尺子；换算只此一处，
 * 不另造日键——渲染处读到的条目就是这一次月读的结果。
 *
 * 四态由调用方各自成词（`optionsExpiryDayCopy`），这里**不判状态**：读不到的那天也照样有事件行，
 * 只是没有数字。
 */
export function optionsExpiryEntryForDay(
  dayEvents: readonly Readonly<{ eventNameKey?: string; scheduledAt: string }>[],
  optionsExpiry: readonly MarketCalendarOptionsExpiry[] | undefined
): MarketCalendarOptionsExpiry | undefined {
  const event = dayEvents.find((candidate) => candidate.eventNameKey === optionsExpiryEventKey)
  if (event === undefined) return undefined
  const day = event.scheduledAt.slice(0, 10)
  return optionsExpiry?.find((entry) => entry.day === day)
}

/**
 * 抽屉那一行文案：**找到条目就取词**，找不到就整行不画。查找与取词在这里合成一次，
 * 抽屉那边只有一行调用——它这一笔之前正好卡在 500 行的体积门禁上。
 */
export function optionsExpiryCopyForDay(
  dayEvents: readonly Readonly<{ eventNameKey?: string; scheduledAt: string }>[],
  optionsExpiry: readonly MarketCalendarOptionsExpiry[] | undefined,
  resolveKey: (key: string) => string,
  formatInstant: (instant: string) => string
): ReturnType<typeof optionsExpiryDayCopy> | undefined {
  const entry = optionsExpiryEntryForDay(dayEvents, optionsExpiry)
  return entry === undefined ? undefined : optionsExpiryDayCopy(entry, resolveKey, formatInstant)
}
