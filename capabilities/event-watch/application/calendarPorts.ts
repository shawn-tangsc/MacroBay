/**
 * 日历同步/调度交给产品的端口（E3，2026-12-18 架构师裁定）。
 *
 * 端口类型在包内结构化声明，不 import 产品类型；产品绑定集中在
 * `dataSourcePortBindings` 旁边（`calendarPortBindings` + bootstrap 的 policy-path 桥）。
 * - 必需端口（PolicyPathLinkPort）：未绑抛 `policy-path-link-port-unregistered`，不静默。
 * - 副作用端口（通知、落地通知、采集流水）：未绑记具名日志后跳过，不抛不假装成功。
 */
export type CalendarRefreshFailureNotice = Readonly<{
  providerId: string
  failureCode?: string
  date: string
  generation: number
}>

export type CalendarNotifyPort = Readonly<{
  refreshFailed(notice: CalendarRefreshFailureNotice, occurredAt: string): void
}>

export type MacroEventLandingPortShape = Readonly<{
  eventId: string
  releaseAt: string
  countryCode: string
  eventNameKey?: string
  title: string
  actual: string
  consensus: string
  previous?: string
  comparison: 'above' | 'below' | 'matched'
  periodicity?: 'yoy' | 'mom'
}>

export type EventLandedPort = Readonly<{
  landed(input: Readonly<{ landings: readonly MacroEventLandingPortShape[]; announced: Map<string, true> }>): void
}>

export type PolicyPathStoresPort = Readonly<{
  policyFacts: unknown
  policyObservations: unknown
  policyMarketLinks: unknown
}>

export type PolicyPathLinkPort = Readonly<{
  stores(): PolicyPathStoresPort
}>

export type StreamLinePort = Readonly<{
  collectionLine(input: Readonly<{
    sourceId: string
    outcome: 'completed' | 'failed' | 'skipped'
    added?: number
    reason?: string
    reasonCode?: string
  }>): void
}>

let policyPathLinkPort: PolicyPathLinkPort | undefined
let calendarNotifyPort: CalendarNotifyPort | undefined
let eventLandedPort: EventLandedPort | undefined
let streamLinePort: StreamLinePort | undefined
let notificationCopyPort: CalendarNotificationCopyPort | undefined
let notificationAuthorPort: CalendarNotificationAuthorPort | undefined

/**
 * E4（播报/解读/提醒）：通知文案与署名仍归产品（文案键过渡期不搬；署名读产品角色表直到 C3）。
 * 两个端口默认永久注入：文案表与角色表迁进能力层时再换实现，端口形状不变。
 */
export type CalendarNotificationCopyPort = Readonly<{
  sentence(language: 'zh-CN' | 'en-US', key: string): string
}>

export type CalendarNotificationAuthorPort = Readonly<{
  author(): string | undefined
}>

export function registerPolicyPathLinkPort(port: PolicyPathLinkPort): void { policyPathLinkPort = port }
export function registerCalendarNotifyPort(port: CalendarNotifyPort): void { calendarNotifyPort = port }
export function registerEventLandedPort(port: EventLandedPort): void { eventLandedPort = port }
export function registerStreamLinePort(port: StreamLinePort): void { streamLinePort = port }
export function registerCalendarNotificationCopyPort(port: CalendarNotificationCopyPort): void {
  notificationCopyPort = port
}
export function registerCalendarNotificationAuthorPort(port: CalendarNotificationAuthorPort): void {
  notificationAuthorPort = port
}

export function resetCalendarPortsForTest(): void {
  policyPathLinkPort = undefined
  calendarNotifyPort = undefined
  eventLandedPort = undefined
  streamLinePort = undefined
  notificationCopyPort = undefined
  notificationAuthorPort = undefined
}

export function requirePolicyPathLinkPort(): PolicyPathLinkPort {
  if (policyPathLinkPort === undefined) throw new Error('policy-path-link-port-unregistered')
  return policyPathLinkPort
}

export async function notifyCalendarRefreshFailure(
  notice: CalendarRefreshFailureNotice,
  occurredAt: string
): Promise<void> {
  if (calendarNotifyPort === undefined) {
    console.warn('calendar-notify-port-unregistered', { providerId: notice.providerId, failureCode: notice.failureCode })
    return
  }
  try {
    await calendarNotifyPort.refreshFailed(notice, occurredAt)
  } catch (error) {
    console.warn('calendar-notify-port-failed', { message: error instanceof Error ? error.message : String(error) })
  }
}

export function emitEventLandings(
  landings: readonly MacroEventLandingPortShape[],
  announced: Map<string, true>
): void {
  if (eventLandedPort === undefined) {
    console.warn('event-landed-port-unregistered', { count: landings.length })
    return
  }
  try {
    eventLandedPort.landed({ landings, announced })
  } catch (error) {
    console.warn('event-landed-port-failed', { message: error instanceof Error ? error.message : String(error) })
  }
}

export function emitCalendarStreamLine(input: Parameters<StreamLinePort['collectionLine']>[0]): void {
  if (streamLinePort === undefined) {
    console.warn('stream-line-port-unregistered', { sourceId: input.sourceId, outcome: input.outcome })
    return
  }
  try {
    streamLinePort.collectionLine(input)
  } catch (error) {
    console.warn('stream-line-port-failed', { message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 通知文案：读到空串＝这一句缺（调用方据此不发），与文案表缺键同一条语义。
 * 未绑定／抛错只记具名日志并返回空串，不抛、不拿一句新的可见文案顶上。
 */
export function calendarNotificationSentence(language: 'zh-CN' | 'en-US', key: string): string {
  if (notificationCopyPort === undefined) {
    console.warn('calendar-notification-copy-port-unregistered', { language, key })
    return ''
  }
  try {
    return notificationCopyPort.sentence(language, key)
  } catch (error) {
    console.warn('calendar-notification-copy-port-failed', {
      language,
      key,
      message: error instanceof Error ? error.message : String(error)
    })
    return ''
  }
}

/** 通知署名：读不到＝角色表里没有这一行，返回 undefined（调用方按既有口径不发/省略）。 */
export function calendarNotificationAuthor(): string | undefined {
  if (notificationAuthorPort === undefined) {
    console.warn('calendar-notification-author-port-unregistered')
    return undefined
  }
  try {
    return notificationAuthorPort.author()
  } catch (error) {
    console.warn('calendar-notification-author-port-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
    return undefined
  }
}
