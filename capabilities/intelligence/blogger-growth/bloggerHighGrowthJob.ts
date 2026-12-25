import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'

import type { BloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import {
  bloggerGrowthBandOf,
  bloggerGrowthThresholds,
  bloggerMetricsPolicy,
  computeBloggerPushSpeed
} from '../contracts/bloggerMetrics'
import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import type {
  BloggerGrowthPushRow,
  BloggerMetricsStore
} from '../store/bloggerMetricsStore'
import { bloggerHighGrowthRendered } from './bloggerHighGrowthCopy'

export type BloggerHighGrowthLog = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

export type BloggerHighGrowthSources = Readonly<{
  now: () => string
  metricsStore: () => BloggerMetricsStore | undefined
  visibility: () => BloggerValueVisibility
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  log?: BloggerHighGrowthLog
}>

export type BloggerHighGrowthRunResult = Readonly<{
  evaluated: number
  phoneSent: number
  phonePending: number
  phoneFailed: number
  weMediaTriggered: number
}>

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 160) : String(error)
}

function parseRendered(raw: string | undefined): NotificationSubmitRequest['rendered'] | undefined {
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as NotificationSubmitRequest['rendered']
    return parsed !== null && typeof parsed === 'object' && parsed['zh-CN'] !== undefined && parsed['en-US'] !== undefined
      ? parsed
      : undefined
  } catch {
    return undefined
  }
}

type SubmitOutcome = Readonly<{
  phoneSent: number
  phonePending: number
  phoneFailed: number
}>

async function submitPhone(
  sources: BloggerHighGrowthSources,
  store: BloggerMetricsStore,
  row: BloggerGrowthPushRow,
  postId: string,
  rendered: NonNullable<NotificationSubmitRequest['rendered']>,
  now: string
): Promise<SubmitOutcome> {
  const log = sources.log ?? (() => undefined)
  if (sources.submitNotification === undefined) {
    store.updateGrowthPush({
      postKey: row.postKey, channel: 'phone', state: 'pending', attempts: row.attempts,
      lastError: 'submit-unavailable', updatedAt: now
    })
    return { phoneSent: 0, phonePending: 1, phoneFailed: 0 }
  }
  try {
    const outcome = await sources.submitNotification({
      eventTypeId: INTELLIGENCE_NOTIFICATION_EVENT_IDS.xBloggersHighGrowth,
      dedupeVars: { builder: 'template', vars: { postId } },
      rendered,
      actions: [],
      occurredAt: now
    })
    if (outcome.kind === 'accepted' || outcome.kind === 'merged') {
      store.updateGrowthPush({
        postKey: row.postKey, channel: 'phone', state: 'sent', attempts: row.attempts,
        notificationRecordId: outcome.recordId, updatedAt: now
      })
      return { phoneSent: 1, phonePending: 0, phoneFailed: 0 }
    }
    const reason = 'reason' in outcome && typeof outcome.reason === 'string' ? outcome.reason : outcome.kind
    store.updateGrowthPush({
      postKey: row.postKey, channel: 'phone', state: 'failed', attempts: row.attempts,
      lastError: reason, updatedAt: now
    })
    return { phoneSent: 0, phonePending: 0, phoneFailed: 1 }
  } catch (error) {
    const attempts = row.attempts + 1
    const terminal = attempts >= bloggerGrowthThresholds.maxAttempts
    store.updateGrowthPush({
      postKey: row.postKey, channel: 'phone', state: terminal ? 'failed' : 'pending', attempts,
      lastError: errorMessage(error), updatedAt: now
    })
    log('warn', 'Blogger high-growth notification submit failed', {
      postKey: row.postKey, channel: 'phone', attempts, terminal, reason: errorMessage(error)
    })
    return { phoneSent: 0, phonePending: terminal ? 0 : 1, phoneFailed: terminal ? 1 : 0 }
  }
}

/**
 * 高增速提醒判定（每帖每通道终身至多一次；手机走平台通知，we-media 仅写 triggered 账本供巳蛇消费）。
 * 阈值只决定是否提醒，不改列表/排序/内容筛选/价值/lead/候选全量；不自动生成或发布。
 */
export async function runBloggerHighGrowth(sources: BloggerHighGrowthSources): Promise<BloggerHighGrowthRunResult> {
  const result = { evaluated: 0, phoneSent: 0, phonePending: 0, phoneFailed: 0, weMediaTriggered: 0 }
  const log = sources.log ?? (() => undefined)
  const now = sources.now()
  const nowMs = Date.parse(now)
  if (!Number.isFinite(nowMs)) {
    log('warn', 'Blogger high-growth run skipped', { marker: 'mi.blogger-growth-push', reason: 'invalid-time' })
    return result
  }
  const store = sources.metricsStore()
  if (store === undefined) {
    log('warn', 'Blogger high-growth run skipped', { marker: 'mi.blogger-growth-push', reason: 'metrics-store-unavailable' })
    return result
  }

  // 先把上一轮 pending 的手机行重试（同 dedupe 键、同 rendered 成品句），过期或到重试上限则终结。
  for (const row of store.listPendingGrowthPushes('phone')) {
    const latest = store.latestByPostKeys([row.postKey]).get(row.postKey)
    if (latest === undefined || !Number.isFinite(Date.parse(latest.postedAt))
      || nowMs - Date.parse(latest.postedAt) > bloggerGrowthThresholds.maxPostAgeMs) {
      store.updateGrowthPush({
        postKey: row.postKey, channel: 'phone', state: 'failed', attempts: row.attempts,
        lastError: 'expired-6h', updatedAt: now
      })
      result.phoneFailed += 1
      continue
    }
    const rendered = parseRendered(row.renderedJson)
    if (rendered === undefined) {
      store.updateGrowthPush({
        postKey: row.postKey, channel: 'phone', state: 'failed', attempts: row.attempts,
        lastError: 'render-missing', updatedAt: now
      })
      result.phoneFailed += 1
      continue
    }
    const outcome = await submitPhone(sources, store, row, latest.postId, rendered, now)
    result.phoneSent += outcome.phoneSent
    result.phonePending += outcome.phonePending
    result.phoneFailed += outcome.phoneFailed
  }

  let visibility: BloggerValueVisibility
  try {
    visibility = sources.visibility()
  } catch (error) {
    log('warn', 'Blogger high-growth evaluation skipped', {
      marker: 'mi.blogger-growth-push', reason: 'blogger-value-store-unavailable', detail: errorMessage(error)
    })
    return result
  }

  const latestRows = store.listLatestInPostedWindow({
    postedFromIso: new Date(nowMs - bloggerGrowthThresholds.maxPostAgeMs).toISOString(),
    postedToIso: now
  })
  for (const latest of latestRows) {
    const postedMs = Date.parse(latest.postedAt)
    const ageMs = nowMs - postedMs
    const band = bloggerGrowthBandOf(ageMs)
    if (!Number.isFinite(postedMs) || band === undefined) continue
    result.evaluated += 1
    const samples = store.samplesForPost(latest.postKey, {
      fromIso: latest.postedAt,
      toIso: now,
      limit: bloggerMetricsPolicy.maxSeriesSamples
    })
    const speed = computeBloggerPushSpeed({ publishedAt: latest.postedAt, asOf: now, samples })
    if (speed.state !== 'available') continue
    let keep: boolean
    try {
      keep = visibility.isPostKeep(latest.postId)
    } catch (error) {
      log('warn', 'Blogger high-growth post skipped', {
        marker: 'mi.blogger-growth-push', postKey: latest.postKey, reason: 'value-unavailable', detail: errorMessage(error)
      })
      continue
    }
    if (!keep) continue

    for (const channel of ['phone', 'we-media'] as const) {
      if (speed.speedPerHour < band[channel]) continue
      if (store.growthPushOf(latest.postKey, channel) !== undefined) continue
      if (channel === 'we-media') {
        const claimed = store.claimGrowthPush({
          postKey: latest.postKey, channel, state: 'triggered',
          speedPerHour: speed.speedPerHour, ageBand: band.ageBand, thresholdPerHour: band[channel],
          t0ObservedAt: speed.t0ObservedAt, t1ObservedAt: speed.t1ObservedAt, now
        })
        if (claimed) {
          result.weMediaTriggered += 1
          log('info', 'Blogger high-growth alert triggered', {
            marker: 'mi.blogger-growth-push', postKey: latest.postKey, channel,
            speedPerHour: speed.speedPerHour, ageBand: band.ageBand, thresholdPerHour: band[channel]
          })
        }
        continue
      }
      const rendered = bloggerHighGrowthRendered(latest.handle, speed.speedPerHour)
      const claimed = store.claimGrowthPush({
        postKey: latest.postKey, channel, state: 'pending',
        speedPerHour: speed.speedPerHour, ageBand: band.ageBand, thresholdPerHour: band[channel],
        t0ObservedAt: speed.t0ObservedAt, t1ObservedAt: speed.t1ObservedAt,
        renderedJson: JSON.stringify(rendered), now
      })
      if (!claimed) continue
      const row = store.growthPushOf(latest.postKey, channel)
      if (row === undefined) continue
      const outcome = await submitPhone(sources, store, row, latest.postId, rendered, now)
      result.phoneSent += outcome.phoneSent
      result.phonePending += outcome.phonePending
      result.phoneFailed += outcome.phoneFailed
    }
  }
  return result
}
