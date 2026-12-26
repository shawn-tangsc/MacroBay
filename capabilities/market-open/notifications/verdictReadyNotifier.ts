/**
 * 酉鸡 · 开盘定调通知发送（市场-open.verdict.ready 独立事件）。
 *
 * 发布成功后发一条（一次发布 recordId+version 一条；定时一天至多一条、手动刷新每版各一条）；
 * 发送失败只吞异常并留日志，不把已发布记录变成失败。失败运行不走到这里。
 * 事件声明在 `notifications/events.ts`；批准档位/开关归平台通知（批准行由签署人加）。
 */
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { DerivationSnapshot } from '../records/dailyStrategyDerivation'
import { verdictReadyPushCopyOf } from '../records/verdictReadyCopy'
import { verdictInvalidatedPushCopyOf } from '../records/verdictInvalidatedCopy'
import { intradayAlertPushCopyOf, intradayTriggerInstantOf } from '../records/intradayAlertCopy'
import type {
  IntradayAnomaly,
  IntradayReview,
  InvalidationEvent,
  InstrumentVerdict,
  RecordRevision
} from '../contracts/verdictRecord'
import { MARKET_OPEN_NOTIFICATION_EVENT_IDS } from './events'

export type MarketOpenNotificationSubmit = (
  request: NotificationSubmitRequest
) => Promise<NotificationSubmitOutcome | unknown>

let configuredSubmit: MarketOpenNotificationSubmit | undefined
let configuredLog: ((level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void) | undefined

export function configureMarketOpenNotifications(input: Readonly<{
  submit?: MarketOpenNotificationSubmit
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}> | undefined): void {
  configuredSubmit = input?.submit
  configuredLog = input?.log
}

export function marketOpenNotificationsConfigured(): boolean {
  return configuredSubmit !== undefined
}

export async function notifyMarketOpenVerdictReady(input: Readonly<{
  revision: RecordRevision
  snapshot: DerivationSnapshot
  timeZone: string
  lateMinutes: number
}>): Promise<boolean> {
  const submit = configuredSubmit
  if (submit === undefined) return false
  const eventTypeId = MARKET_OPEN_NOTIFICATION_EVENT_IDS.verdictReady
  const rendered = verdictReadyPushCopyOf(input)
  const request = {
    eventTypeId,
    producerId: 'market-open',
    dedupeVars: {
      builder: 'template',
      vars: { recordId: input.revision.recordId, version: String(input.revision.version) }
    },
    rendered,
    actions: [],
    occurredAt: input.revision.publishedAt,
    sourceAgentId: 'zodiac-rooster'
  } as unknown as NotificationSubmitRequest
  try {
    const outcome = await submit(request)
    const accepted = outcome !== null && typeof outcome === 'object'
      && (outcome as { kind?: unknown }).kind !== 'rejected'
    if (!accepted) {
      configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_NOT_ACCEPTED', { eventTypeId })
    }
    return accepted
  } catch (error) {
    configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_SUBMIT_FAILED', {
      eventTypeId,
      message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}


/**
 * 判断失效通知：监听作业**首次写入失效事件后**调用（`inserted` 才发，重 tick/重启不重发）。
 * 失败只吞异常并留日志，不把已写入的失效事件改回去。
 */
export async function notifyMarketOpenVerdictInvalidated(input: Readonly<{
  revision: RecordRevision
  instrument: InstrumentVerdict
  event: InvalidationEvent
  timeZone: string
}>): Promise<boolean> {
  const submit = configuredSubmit
  if (submit === undefined) return false
  const eventTypeId = MARKET_OPEN_NOTIFICATION_EVENT_IDS.verdictInvalidated
  const rendered = verdictInvalidatedPushCopyOf(input)
  const request = {
    eventTypeId,
    producerId: 'market-open',
    dedupeVars: {
      builder: 'template',
      vars: {
        recordId: input.revision.recordId,
        version: String(input.revision.version),
        instrument: input.event.instrument,
        horizon: input.event.horizon
      }
    },
    rendered,
    actions: [],
    occurredAt: input.event.triggeredAt,
    sourceAgentId: 'zodiac-rooster'
  } as unknown as NotificationSubmitRequest
  try {
    const outcome = await submit(request)
    const accepted = outcome !== null && typeof outcome === 'object'
      && (outcome as { kind?: unknown }).kind !== 'rejected'
    if (!accepted) configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_NOT_ACCEPTED', { eventTypeId })
    return accepted
  } catch (error) {
    configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_SUBMIT_FAILED', {
      eventTypeId,
      message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}

/**
 * 盘中异动通知：复判成功写回（状态从 pending/running 变 succeeded）后调用一次；
 * `(recordId, version, reviewId)` 至多一条；失败只记日志，不改复判结果。
 */
export async function notifyMarketOpenIntradayAlert(input: Readonly<{
  revision: RecordRevision
  review: IntradayReview
  anomalies: readonly IntradayAnomaly[]
  timeZone: string
}>): Promise<boolean> {
  const submit = configuredSubmit
  if (submit === undefined) return false
  const eventTypeId = MARKET_OPEN_NOTIFICATION_EVENT_IDS.intradayAlert
  const rendered = intradayAlertPushCopyOf(input)
  const occurredAt = intradayTriggerInstantOf(input.anomalies) ?? input.review.completedAt ?? input.review.createdAt
  const request = {
    eventTypeId,
    producerId: 'market-open',
    dedupeVars: {
      builder: 'template',
      vars: {
        recordId: input.revision.recordId,
        version: String(input.revision.version),
        reviewId: input.review.reviewId
      }
    },
    rendered,
    actions: [],
    occurredAt,
    sourceAgentId: 'zodiac-rooster'
  } as unknown as NotificationSubmitRequest
  try {
    const outcome = await submit(request)
    const accepted = outcome !== null && typeof outcome === 'object'
      && (outcome as { kind?: unknown }).kind !== 'rejected'
    if (!accepted) configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_NOT_ACCEPTED', { eventTypeId })
    return accepted
  } catch (error) {
    configuredLog?.('warn', 'MARKET_OPEN_NOTIFICATION_SUBMIT_FAILED', {
      eventTypeId,
      message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}
