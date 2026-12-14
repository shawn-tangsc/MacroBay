import { notificationAuthorOf } from '../../../contracts/notificationAuthorAgent'

/**
 * 这条播报送出去时署谁：**宏观日历这条线＝辰龙**（`macro-calendar` 那行）。
 *
 * 只认角色表一处（`notificationAuthorOf` → `agentRoles`）。2026-12-15 之前发布类与日期类各写死
 * `macro-event-analyst`——那是已退役的智能体，读者在手机上回复播报，问题会被交给一个不存在的角色。
 *
 * 取不到就返回 `undefined`：**不回落退役 id，也不换一个看起来像的角色**。调用方自己决定
 * 「不署」还是「整趟不发」——自动播报选后者（见 `calendarEventReminderJob`）。
 */
export function calendarBroadcastAuthor(): string | undefined {
  return notificationAuthorOf('macro-calendar')
}

/**
 * 把作者放成**可缺省的字段**：取不到就整个键不出现，而不是写一个空串或一个占位 id。
 *
 * 手动播报与自动播报共用这一处，免得两处各写一遍三元、漂成两种行为。
 */
export function calendarBroadcastAuthorField(): Readonly<{ sourceAgentId?: string }> {
  const author = calendarBroadcastAuthor()
  return author === undefined ? {} : { sourceAgentId: author }
}
