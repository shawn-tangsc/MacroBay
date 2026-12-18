import type { MarketCalendarClient } from '../../shared/ipc/marketCalendarClient'
import { readMarketCalendarMonth, type MarketCalendarMonthRead } from '@capabilities/event-watch/ui'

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

/**
 * **失败也要记账**（Chief 2026-12-10，止血流）。
 *
 * 2026-12-09 18:52 那次：主进程 8 分钟记了 6117 条月读回落（≈12 次/秒），同一时段渲染层
 * 「Maximum update depth exceeded」235 条——读失败被渲染循环带着一次次重发，谁也没刹车。
 * 在途去重挡不住这种：上一发**已经落地**，下一发是新一次调用。
 *
 * 于是同一个 key 的失败在 `monthReadFailureFloorMs` 之内**直接用上一次的失败结论**，
 * 不再发 IPC；过了这个窗口才允许自动再试一次。读者手动点「重试」走 `retry: true`，不受这条限制
 * ——失败后不许自动重试，但读者本人要求的重试必须立刻生效。
 */
export const monthReadFailureFloorMs = 5_000

const failedAt = new Map<string, number>()

const keyOf = (key: MonthReadKey): string => `${key.month}|${key.locale}|${key.asOf}`

export type MonthReadKey = Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>

export type MonthReadOptions = Readonly<{
  /** 读者按下的「重试」：越过失败窗口，立刻真读一次。 */
  retry?: boolean
  /** 用例注入的时钟；生产不传，用 `Date.now`。 */
  now?: () => number
}>

export function readMonthOnce(
  client: Pick<MarketCalendarClient, 'queryMonth'>,
  key: MonthReadKey,
  options: MonthReadOptions = {}
): Promise<MarketCalendarMonthRead | null> {
  const id = keyOf(key)
  const pending = inFlight.get(id)
  if (pending !== undefined) return pending
  const now = options.now ?? Date.now
  const failed = failedAt.get(id)
  if (options.retry !== true && failed !== undefined && now() - failed < monthReadFailureFloorMs) {
    // 上一次刚失败：连 IPC 都不发。界面此时显示的是**上一次的失败结论**（错误态 + 重试按钮），
    // 不是「正在读」，所以不会出现「转圈转到读者以为卡死」。
    return Promise.resolve(null)
  }
  const started = readMarketCalendarMonth(client, key)
    .then((result) => {
      // 落地（成功或失败）就放掉在途表：失败也要放，否则一次读不到会让这个月永远拿同一个失败。
      if (result === null) failedAt.set(id, now())
      else failedAt.delete(id)
      return result
    })
    .finally(() => { inFlight.delete(id) })
  inFlight.set(id, started)
  return started
}

/** 用例用：别让上一个用例的在途请求与失败记录串到下一个。 */
export function resetMonthReadOnce(): void {
  inFlight.clear()
  failedAt.clear()
}
