import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { PositioningPanelText } from './positioningText'

/**
 * 强平判定的三种说法（2026-11-08 定形，2026-12-09 抽成一处）：卡面脚注一行、抽屉第 ⑤ 段一行，
 * 同一份投影、同一套互斥判据——**两处不许各算一套**，否则同一天会给出两个结论。
 *
 * - `noHit`：读到了、判完了、零命中；
 * - `unreadable`：规则那次没读到（这一种才给重试）；
 * - `insufficient`：读到了但成交量腿不齐，这次不下结论。
 *
 * 整卡本身不可用时（空 / 读失败 / 加载中）返回 `undefined`：骨架与状态行已经在说同一件事，
 * 再由这里补一句就变成两个入口在讲同一件没发生的判定。
 */
export type PositioningLiquidationNote = 'noHit' | 'unreadable' | 'insufficient'

export function positioningLiquidationNote(
  positioning: DashboardPositioningViewState
): PositioningLiquidationNote | undefined {
  if (positioning.state !== 'available') return undefined
  // 判据直接读投影里的牌子状态（不从「显示哪些牌子」过滤后的结果取：`hidden` 恰恰是被过滤掉的
  // 那一种，而「没命中」正是它）。
  if (positioning.signal.state === 'alert') return undefined
  if (positioning.signal.state === 'unreadable') return 'unreadable'
  if (positioning.signal.state === 'insufficient') return 'insufficient'
  return 'noHit'
}

export function positioningLiquidationNoteText(
  note: PositioningLiquidationNote | undefined,
  text: PositioningPanelText
): string | undefined {
  if (note === undefined) return undefined
  if (note === 'noHit') return text.liquidationNoteNoHit
  if (note === 'unreadable') return text.liquidationNoteUnreadable
  return text.liquidationNoteInsufficient
}
