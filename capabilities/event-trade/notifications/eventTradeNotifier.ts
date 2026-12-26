/**
 * 事件交易 · 通知生产端（技术契约 §5 / §10.3）。
 *
 * 发布 / 命中 / 落库即发（实时、事件驱动，不靠轮询）；去重键交给平台模板；平台路由到所有已启用
 * 通道，实际投递按批准档与读者开关。发送失败只吞异常并留日志，**不挡确定性结果**。
 * 只有「act」与「wait 触发后的判断」才出结论通知：`pass` / 失败 / 背景 / 线索 / 执行不了不走到这里。
 */
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { EventTradeRevision } from '../contracts/eventTradeRecords'
import { EVENT_TRADE_NOTIFICATION_EVENT_IDS } from './events'

export type EventTradeNotificationSubmit = (
  request: NotificationSubmitRequest
) => Promise<NotificationSubmitOutcome | unknown>

let configuredSubmit: EventTradeNotificationSubmit | undefined
let configuredLog: ((level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void) | undefined

export function configureEventTradeNotifications(input: Readonly<{
  submit?: EventTradeNotificationSubmit
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}> | undefined): void {
  configuredSubmit = input?.submit
  configuredLog = input?.log
}

const PRODUCER_ID = 'event-trade'

async function submitSafely(eventTypeId: string, request: NotificationSubmitRequest): Promise<boolean> {
  if (configuredSubmit === undefined) return false
  try {
    const outcome = await configuredSubmit(request)
    const accepted = outcome !== null && typeof outcome === 'object'
      && (outcome as { kind?: unknown }).kind !== 'rejected'
    if (!accepted) configuredLog?.('warn', 'EVENT_TRADE_NOTIFICATION_NOT_ACCEPTED', { eventTypeId })
    return accepted
  } catch (error) {
    configuredLog?.('warn', 'EVENT_TRADE_NOTIFICATION_SUBMIT_FAILED', {
      eventTypeId,
      message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}

type CommonFields = Readonly<{ eventName: string; instrument: string }>

function baseRequest(eventTypeId: string, occurredAt: string, dedupe: Readonly<{ vars: Readonly<Record<string, string>> }>, params: CommonFields, body: Readonly<Record<string, string>>): NotificationSubmitRequest {
  return {
    eventTypeId,
    producerId: PRODUCER_ID,
    dedupeVars: { builder: 'template', vars: dedupe.vars },
    actions: [],
    occurredAt,
    titleParams: { eventName: params.eventName, instrument: params.instrument },
    bodyParams: { eventName: params.eventName, instrument: params.instrument, ...body }
  } as NotificationSubmitRequest
}

/** 结论发布（act / wait→触发落成新 revision）：日程走 scheduled-conclusion，突发走 sudden-conclusion。 */
export async function notifyEventTradeConclusionPublished(input: Readonly<{
  revision: EventTradeRevision
  lateMinutes?: number
}>): Promise<boolean> {
  const revision = input.revision
  const eventTypeId = revision.eventSourceType === 'scheduled'
    ? EVENT_TRADE_NOTIFICATION_EVENT_IDS.scheduledConclusion
    : EVENT_TRADE_NOTIFICATION_EVENT_IDS.suddenConclusion
  const request = baseRequest(
    eventTypeId,
    revision.publishedAt,
    { vars: { recordId: revision.recordId, version: String(revision.version) } },
    { eventName: revision.eventName, instrument: revision.instrument },
    {
      action: revision.action,
      directionProbability: String(revision.directionProbability),
      confidence: revision.confidence,
      lateMinutes: String(input.lateMinutes ?? 0)
    }
  )
  return submitSafely(eventTypeId, request)
}

/** 止损首次命中（首次命中时发一条；一条建议只一次）。 */
export async function notifyEventTradeStopTriggered(input: Readonly<{
  recordId: string
  version: number
  eventName: string
  instrument: string
  conditionIndex: number
  triggeredAt: string
}>): Promise<boolean> {
  const eventTypeId = EVENT_TRADE_NOTIFICATION_EVENT_IDS.stopTriggered
  const request = baseRequest(
    eventTypeId,
    input.triggeredAt,
    { vars: { recordId: input.recordId, version: String(input.version) } },
    { eventName: input.eventName, instrument: input.instrument },
    { conditionIndex: String(input.conditionIndex) }
  )
  return submitSafely(eventTypeId, request)
}

/** 等确认触发（waitFor 满足、按预写 calls 假设成交时发一条；过期不推）。 */
export async function notifyEventTradeWaitTriggered(input: Readonly<{
  eventKey: string
  waitWorkVersion: number
  instrument: string
  eventName: string
  triggeredAt: string
}>): Promise<boolean> {
  const eventTypeId = EVENT_TRADE_NOTIFICATION_EVENT_IDS.waitTriggered
  const request = baseRequest(
    eventTypeId,
    input.triggeredAt,
    { vars: { eventKey: input.eventKey, waitWorkVersion: String(input.waitWorkVersion), instrument: input.instrument } },
    { eventName: input.eventName, instrument: input.instrument },
    {}
  )
  return submitSafely(eventTypeId, request)
}

/** 到期复盘文字落库时（确定性核对先落；文字失败不推；重试成功后至多一次）。 */
export async function notifyEventTradeExpiryReview(input: Readonly<{
  recordId: string
  version: number
  eventName: string
  instrument: string
  outcome: string
  reviewedAt: string
}>): Promise<boolean> {
  const eventTypeId = EVENT_TRADE_NOTIFICATION_EVENT_IDS.expiryReview
  const request = baseRequest(
    eventTypeId,
    input.reviewedAt,
    { vars: { recordId: input.recordId, version: String(input.version) } },
    { eventName: input.eventName, instrument: input.instrument },
    { outcome: input.outcome }
  )
  return submitSafely(eventTypeId, request)
}
