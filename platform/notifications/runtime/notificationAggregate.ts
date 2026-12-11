/**
 * 容量第三层：当日写入上限触发时，把被折叠的原文压成一条聚合记录（runtime §9）。
 *
 * 原文**不落库**，但「今天还出过几条」必须留下；聚合记录本身受同一保留期约束。
 * 从 legacy 提交路径拆出来，新的 `submit()` 也走这一处，删旧路径时不会把行为一起删掉。
 */
import { createNotificationId } from '../store/notificationStore'
import type {
  NotificationChannel,
  NotificationRecord,
  NotificationRequest
} from '../contracts/notificationContracts'
import {
  decideNotificationBreaker,
  pruneNotificationDailyCounters,
  utcDayOf
} from './notificationBreaker'
import type { NotificationDailyCounters } from '../store/notificationStore'


export function countSameEventToday(
  records: readonly NotificationRecord[],
  eventTypeId: string,
  now: string
): { count: number; lastOccurredAt: string | null } {
  const day = utcDayOf(now)
  let count = 0
  let lastOccurredAt: string | null = null
  for (const record of records) {
    if (record.eventTypeId !== eventTypeId) continue
    if (utcDayOf(record.createdAt) !== day) continue
    count += 1
    if (lastOccurredAt === null || record.createdAt > lastOccurredAt) lastOccurredAt = record.createdAt
  }
  return { count, lastOccurredAt }
}

/**
 * 当日上限（或最小间隔）拒了这一条时，把「今天还出过一次」记进最后那条同事件记录，
 * 而不是让它彻底消失：读者看到的是「共 N 次」，排障在记录上能读到被压掉的原因。
 *
 * 这不新建记录、不重推，只更新计数与原因——所以它不会绕过上限，也不会多出一条。
 */
export function foldSuppressedIntoLatest(input: {
  records: readonly NotificationRecord[]
  eventTypeId: string
  now: string
  reason: 'daily-limit-reached' | 'minimum-gap-active'
}): { records: NotificationRecord[]; record: NotificationRecord } | undefined {
  const day = utcDayOf(input.now)
  let latest: NotificationRecord | undefined
  for (const record of input.records) {
    if (record.eventTypeId !== input.eventTypeId) continue
    if (utcDayOf(record.createdAt) !== day) continue
    if (latest === undefined || record.createdAt > latest.createdAt) latest = record
  }
  if (latest === undefined) return undefined
  const folded: NotificationRecord = {
    ...latest,
    occurrenceCount: latest.occurrenceCount + 1,
    updatedAt: input.now,
    safeMetadata: { ...latest.safeMetadata, lastSuppressedReason: input.reason, lastSuppressedAt: input.now }
  }
  return {
    records: input.records.map((record) => (record.id === folded.id ? folded : record)),
    record: folded
  }
}

/**
 * 自检那条旧构造路径用的形状助手：打断式通道会把 `center` 补进 `channels`。
 *
 * 2026-11-18 起 `center` 是**批准档之一**，不再无条件注入（见 `effectiveLevels`）；
 * 自检事件本身批准里就有 center，所以这里只是保持那条请求的形状不变，不是「必达」规则。
 */
export function withCenterForDisruptiveChannels(
  request: NotificationRequest,
  channels: readonly NotificationChannel[]
): NotificationChannel[] {
  const disruptive = channels.some((channel) => channel === 'desktop' || channel === 'toast' || channel === 'popup')
  if (!disruptive || channels.includes('center')) return [...channels]
  return ['center', ...channels]
}


/**
 * 当日写入上限判定：超过就折叠，否则只把新计数交回去。runtime 只管落库/广播，
 * 决策与聚合都在这里，删旧提交路径时不会把 T2/T10 的行为一起删掉。
 */
export function decideDailyCap(input: {
  records: readonly NotificationRecord[]
  request: NotificationRequest
  ownerId: string
  counters: NotificationDailyCounters
  now: string
}):
  | { fold: true; counters: NotificationDailyCounters; used: number }
  | { fold: false; counters: NotificationDailyCounters } {
  const breaker = decideNotificationBreaker({
    counters: input.counters,
    ownerId: input.ownerId,
    now: input.now
  })
  const counters = pruneNotificationDailyCounters(breaker.counters, input.now)
  // 2026-12-11：上限触发**不再写空壳聚合行**——丢弃原文、只保留计数（按 owner × UTC 日）。
  // 读者看不出「同类通知较多」发生了什么，它也不可点；条数由异常事件的 occurrenceCount 与这里计数承载。
  if (breaker.action !== 'fold') return { fold: false, counters }
  return { fold: true, counters, used: breaker.used }
}
