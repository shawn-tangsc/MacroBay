import { createHash } from 'node:crypto'

import type { NotificationDailyCounters } from '../store/notificationStore'

/**
 * 熔断计数：**独立持久化，不能从记录反推**（类型定义在 store，随记录存同一份 JSON）。
 *
 * 键按**世界标准时间**的日界分桶：这是「计数的一天」，不是读者的一天——
 * 改成读者时区会让换时区重置当天配额。
 */

export const notificationBreakerPolicy = Object.freeze({
  defaultDailyLimit: 50,
  /** 计数只保留最近几天，超出上限的记录本身已经被保留期剪掉了，计数没有长期价值。 */
  counterRetentionDays: 7
})

export function utcDayOf(instant: string): string {
  const date = new Date(instant)
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : ''
}

/**
 * 计数分两种桶，**不共享**（2026-12-01：桌面噪声把手机的额度吃光，手机整条被折叠）。
 * - `center`：写进通知中心的记录数，超了照旧折叠（压噪声）；
 * - `channel`：真到手机的投递，按**去重故事**计数（一个故事一天只占一格）。
 * 会真发手机的记录**不进 center 桶**，所以中心再吵也挤不掉手机。
 */
export type NotificationCounterKind = 'center' | 'channel'

export function notificationCounterKey(ownerId: string, instant: string, kind: NotificationCounterKind = 'center'): string {
  return `${kind}|${ownerId}|${utcDayOf(instant)}`
}

/** 旧形状的键（只有 `owner|day`）：读的时候并进 center 桶，免得升级当天额度凭空回涨。 */
export function legacyCounterKey(ownerId: string, instant: string): string {
  return `${ownerId}|${utcDayOf(instant)}`
}

export function channelStoryCounterPrefix(ownerId: string, eventTypeId: string): string {
  return `channel|${ownerId}|${eventTypeId}|`
}

/**
 * 手机额度按**去重故事**算：一条故事一个键，值恒 1。
 * 用键而不是数组，是因为 `NotificationDailyCounters` 就是 `Record<string, number>`——
 * 不为了一个「今天推过哪几个故事」改存储形状。
 */
export function channelStoryCounterKey(ownerId: string, eventTypeId: string, dedupeKey: string, instant: string): string {
  const digest = createHash('sha256').update(dedupeKey).digest('hex').slice(0, 16)
  return `${channelStoryCounterPrefix(ownerId, eventTypeId)}${digest}|${utcDayOf(instant)}`
}

export function countChannelStories(
  counters: NotificationDailyCounters,
  ownerId: string,
  eventTypeId: string,
  instant: string
): number {
  const prefix = channelStoryCounterPrefix(ownerId, eventTypeId)
  const day = utcDayOf(instant)
  let count = 0
  for (const key of Object.keys(counters)) {
    if (key.startsWith(prefix) && key.endsWith(`|${day}`)) count += 1
  }
  return count
}

/**
 * 手机这一档的额度判定。`limit` 缺省＝不限（没声明就不拦）。
 * 同一故事再来一次不涨额度——它不是新的一次打扰。
 */
export function decideChannelQuota(input: Readonly<{
  counters: NotificationDailyCounters
  ownerId: string
  eventTypeId: string
  dedupeKey: string | undefined
  now: string
  limit?: number
}>): { counters: NotificationDailyCounters; allowed: boolean; used: number } {
  const used = countChannelStories(input.counters, input.ownerId, input.eventTypeId, input.now)
  if (input.limit === undefined) return { counters: input.counters, allowed: true, used }
  if (used >= input.limit) return { counters: input.counters, allowed: false, used }
  // 没有去重键就没有「故事」：按已用数放行，但这一条不占格（重复提交由合并逻辑管）。
  if (input.dedupeKey === undefined) return { counters: input.counters, allowed: true, used }
  const key = channelStoryCounterKey(input.ownerId, input.eventTypeId, input.dedupeKey, input.now)
  // 这个故事今天已经占过格：不再加，也不重复打扰计数。
  if (input.counters[key] !== undefined) return { counters: input.counters, allowed: true, used }
  const counters = { ...input.counters, [key]: 1 }
  return { counters, allowed: true, used: used + 1 }
}

export type NotificationBreakerDecision =
  | { action: 'write'; counters: NotificationDailyCounters; used: number; limit: number }
  | { action: 'fold'; counters: NotificationDailyCounters; used: number; limit: number }

/**
 * 记一次写入并给出处置：`write` = 正常落库，`fold` = 只写聚合记录、原文不落库。
 *
 * 判据是「写入后是否超过上限」：上限 50 时第 51 条开始折叠，前 50 条正常落库。
 */
export function decideNotificationBreaker(input: Readonly<{
  counters: NotificationDailyCounters
  ownerId: string
  now: string
  limit?: number
  kind?: NotificationCounterKind
}>): NotificationBreakerDecision {
  const limit = normalizeLimit(input.limit)
  const kind = input.kind ?? 'center'
  const key = notificationCounterKey(input.ownerId, input.now, kind)
  // center 桶把旧形状的键并进来：升级当天不因换键把已经用掉的额度清零。
  const used = Math.max(
    0,
    input.counters[key] ?? 0,
    kind === 'center' ? input.counters[legacyCounterKey(input.ownerId, input.now)] ?? 0 : 0
  )
  const nextUsed = used + 1
  const counters = { ...input.counters, [key]: nextUsed }
  return {
    action: nextUsed > limit ? 'fold' : 'write',
    counters,
    used: nextUsed,
    limit
  }
}

/** 丢掉超出保留期的计数桶；坏键一并丢弃，避免一份脏数据让文件永远不缩。 */
export function pruneNotificationDailyCounters(
  counters: NotificationDailyCounters,
  now: string,
  retentionDays = notificationBreakerPolicy.counterRetentionDays
): NotificationDailyCounters {
  const todayMs = Date.parse(`${utcDayOf(now)}T00:00:00.000Z`)
  if (!Number.isFinite(todayMs)) return { ...counters }
  const cutoffDay = new Date(todayMs - Math.max(1, retentionDays) * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)

  const kept: NotificationDailyCounters = {}
  for (const [key, value] of Object.entries(counters)) {
    // 日界永远在最后一段：键形状有 `owner|day`（旧）与 `kind|owner|…|day`（新）两种，
    // 按位置取第二段会把新键误判成坏键、当天就剪掉。
    const day = key.slice(key.lastIndexOf('|') + 1)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < cutoffDay) continue
    kept[key] = value
  }
  return kept
}

function normalizeLimit(value: number | undefined): number {
  if (!Number.isFinite(value) || (value ?? 0) <= 0) return notificationBreakerPolicy.defaultDailyLimit
  return Math.max(1, Math.floor(value as number))
}
