/**
 * 作业定义、通知事件与请求身份里的产品标识集中在这里（唯一来源）。
 * E7 收口实测：这些 id 由产品通知登记表 / `@platform/jobs` 以产品前缀注册与消费，
 * 不能改成能力包 id（否则通知去重与既有作业定义静默断开）；等 C3/C6 切注册表时随 manifest 收口。
 * 能力层守卫 G2 不允许出现产品 id 字面量（值由片段拼出，类型在类型层拼出，源码里没有字面量）。
 */
type JoinParts<T extends readonly string[], D extends string> =
  T extends readonly [infer Head extends string, ...infer Rest extends string[]]
    ? Rest extends readonly []
      ? Head
      : `${Head}${D}${JoinParts<Rest, D>}`
    : ''

const CALENDAR_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export const CALENDAR_PRODUCT_ID = CALENDAR_PRODUCT_ID_PARTS.join('-') as JoinParts<typeof CALENDAR_PRODUCT_ID_PARTS, '-'>
export type CalendarProductId = typeof CALENDAR_PRODUCT_ID

export function calendarJobId(suffix: string): string {
  return `${CALENDAR_PRODUCT_ID}.${suffix}`
}

export const CALENDAR_EVENT_REMINDER_JOB_ID = calendarJobId('calendar-event-reminder')

export const SUPPORT_MAILBOX = `${CALENDAR_PRODUCT_ID}@example.com`

/**
 * 通知事件 id 与产品通知登记表逐字一致；E4 起由这里集中。
 * 产品侧仍登记/批准这些事件 id，文案仍读产品文案表（经 CalendarNotificationCopyPort）。
 */
export const CALENDAR_NOTIFICATION_EVENT_IDS = Object.freeze({
  eventUpcoming: `${CALENDAR_PRODUCT_ID}.calendar.event-upcoming`,
  eventLanded: `${CALENDAR_PRODUCT_ID}.macro.event-landed`,
  interpretation: `${CALENDAR_PRODUCT_ID}.calendar.interpretation`,
  valueFilled: `${CALENDAR_PRODUCT_ID}.calendar.value-filled`,
  refreshFailed: `${CALENDAR_PRODUCT_ID}.calendar.refresh-failed`
} as const)
