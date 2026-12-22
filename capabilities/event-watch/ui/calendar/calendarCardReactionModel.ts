import type { CalendarCardProjection, CalendarCardRow } from './projectUpcomingCalendarCard'

/**
 * 「这次发布前后各 30 分钟，四条线各自走了多少」（原型 ④：已公布行下面的那一行）。
 *
 * 这里只留**纯投影/显示口径**（策略、行上的反应形状、锚点求取与贴回投影）。
 * 真正读跨资产快照的 `createCalendarCardReactionReader` 仍归产品挂载处注入。
 */
export const calendarCardReactionPolicy = Object.freeze({
  version: 'marketIntelligenceCalendarCardReactionPolicy.v1',
  /** 事件两侧各取这么长：原型写的是「±30分」。 */
  windowMs: 30 * 60 * 1_000,
  /**
   * The line order. The dollar is a macro-proxy curve on the same grid, not a collected symbol, but
   * it is the first thing a macro release moves — a rate surprise priced without it is half a move.
   */
  displayOrder: Object.freeze(['index', 'btc', 'eth', 'dxy'] as const)
})

export type CalendarCardReactionId = 'index' | 'btc' | 'eth' | 'dxy'

/** 每条线在这段窗口里的收益（%）。`null` = 这条线在这一段答不出来，卡片就不印它。 */
export type CalendarCardReaction = Readonly<Record<CalendarCardReactionId, number | null>>

/**
 * 需要读反应的行时刻，按出现顺序去重。
 *
 * 只有「最近已公布（有变化）」且显示了自己时刻的行才有窗口：还没发布的没有反应可言，只给了日期的
 * 没有时刻可依。去重是因为同一分钟里的两条发布共用一个窗口——一次读，两行都用。
 */
export function reactionAnchors(rows: readonly CalendarCardRow[]): readonly string[] {
  const anchors: string[] = []
  for (const row of rows) {
    if (row.kind !== 'released-changed' || row.at === null) continue
    if (!Number.isFinite(Date.parse(row.at))) continue
    if (!anchors.includes(row.at)) anchors.push(row.at)
  }
  return Object.freeze(anchors)
}

/** 把读回来的反应贴到对应时刻的行上；没有读数的行不带字段，卡片据此决定画不画。 */
export function attachReactions(
  projection: CalendarCardProjection,
  reactions: ReadonlyMap<string, CalendarCardReaction>
): CalendarCardProjection {
  if (reactions.size === 0) return projection
  return {
    ...projection,
    today: projection.today.map(row => {
      const reaction = row.at === null ? undefined : reactions.get(row.at)
      return reaction === undefined ? row : { ...row, reaction }
    })
  }
}
