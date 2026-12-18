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

export function registerPolicyPathLinkPort(port: PolicyPathLinkPort): void { policyPathLinkPort = port }
export function registerCalendarNotifyPort(port: CalendarNotifyPort): void { calendarNotifyPort = port }
export function registerEventLandedPort(port: EventLandedPort): void { eventLandedPort = port }
export function registerStreamLinePort(port: StreamLinePort): void { streamLinePort = port }

export function resetCalendarPortsForTest(): void {
  policyPathLinkPort = undefined
  calendarNotifyPort = undefined
  eventLandedPort = undefined
  streamLinePort = undefined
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
