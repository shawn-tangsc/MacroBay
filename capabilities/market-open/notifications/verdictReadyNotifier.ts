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
import type { RecordRevision } from '../contracts/verdictRecord'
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
