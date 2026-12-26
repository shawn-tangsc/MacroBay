import { calendarNotificationAuthor } from '../application/calendarPorts'

/**
 * 宏观日历这条线推出的通知（播报、解读……）**署谁**：丑牛（运行时实际绑定是
 * `eventWatchActorDeclaration.actorKey = zodiac-ox`；旧注释写「辰龙」是归属误记）。
 *
 * 只认角色表一处（产品绑定 `CalendarNotificationAuthorPort` → `notificationAuthorOf` → `agentRoles`）。2026-12-15 之前：播报的发布类与日期类
 * 各写死 `macro-event-analyst`（已退役的智能体），解读推送干脆一个作者都不传——读者在手机上回复，
 * 问题会被交给一个不存在的角色、或者落到平台默认角色。
 *
 * 取不到就返回 `undefined`：**不回落退役 id，也不换一个看起来像的角色**。调用方自己决定
 * 「不署」还是「整趟不发」——播报选后者（见 `calendarEventReminderJob`），解读同样是后者。
 */
export function macroCalendarAuthor(): string | undefined {
  return calendarNotificationAuthor()
}

/**
 * 把作者放成**可缺省的字段**：取不到就整个键不出现，而不是写一个空串或一个占位 id。
 *
 * 播报与解读共用这一处，免得几处各写一遍三元、漂成几种行为。
 */
export function macroCalendarAuthorField(): Readonly<{ sourceAgentId?: string }> {
  const author = macroCalendarAuthor()
  return author === undefined ? {} : { sourceAgentId: author }
}
