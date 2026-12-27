import type {
  NotificationAction,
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
import type { XBloggerWhitelistResolved } from '../contracts/xBloggerWhitelist'
import {
  INTELLIGENCE_NOTIFICATION_EVENT_IDS,
  INTELLIGENCE_PRODUCT_ID,
  OPEN_BLOGGER_POST_ACTION_KEY
} from '../contracts/intelligenceIdentity'
import type {
  BloggerGrowthPushRow,
  BloggerMetricsStore
} from '../store/bloggerMetricsStore'
import {
  bloggerHighGrowthActions,
  bloggerHighGrowthExcerptsOf,
  bloggerHighGrowthIdentityOf,
  bloggerHighGrowthRendered
} from './bloggerHighGrowthCopy'

export type BloggerHighGrowthLog = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

export type BloggerHighGrowthSources = Readonly<{
  now: () => string
  metricsStore: () => BloggerMetricsStore | undefined
  visibility: () => BloggerValueVisibility
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 当前 raw 博主帖正文/URL/显示名（摘要、看原帖动作与身份句用）；raw 不在/不可读返回 undefined。 */
  readRawBloggerPost?: (postId: string) => Readonly<{
    text: string
    textState: 'available' | 'unreadable'
    url: string
    displayName?: string
  }> | undefined
  /** 当前有效白名单（文件 ok / missing→defaults）；读失败/不可用返回 undefined 或 error，不阻断提醒。 */
  readWhitelist?: () => XBloggerWhitelistResolved | undefined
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
  actions: readonly NotificationAction[],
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
      actions,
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

function isOpenBloggerPostAction(value: unknown): value is NotificationAction {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const action = value as Record<string, unknown>
  if (Object.keys(action).some((key) => !['id', 'kind', 'url', 'labelRef'].includes(key))) return false
  if (action.id !== 'open-blogger-post' || action.kind !== 'open-external') return false
  if (typeof action.url !== 'string' || action.url.trim() === '') return false
  try {
    const parsed = new URL(action.url)
    if (parsed.protocol !== 'https:' || parsed.hostname === '') return false
  } catch {
    return false
  }
  const ref = action.labelRef
  if (ref === null || typeof ref !== 'object' || Array.isArray(ref)) return false
  const labelRef = ref as Record<string, unknown>
  return labelRef.scope === 'product'
    && labelRef.productId === INTELLIGENCE_PRODUCT_ID
    && labelRef.key === OPEN_BLOGGER_POST_ACTION_KEY
    && labelRef.params === undefined
}

/**
 * 账本里的 `actions_json` 只由本能力写入（无动作 `[]` 或一个合法 open-external）；
 * 非数组、条目形状不合法、多于一个动作、URL 非 https 等一律整体回落 `[]` 并 warn，
 * 仍按原句/摘要发出，不让畸形条目导致平台拒收整条提醒。
 */
function parseActionsJson(raw: string | undefined, log: (message: string, fields: Readonly<Record<string, unknown>>) => void, postKey: string): readonly NotificationAction[] {
  if (raw === undefined) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      log('Blogger high-growth actions_json malformed', { postKey, reason: 'not-array' })
      return []
    }
    if (parsed.length > 1 || parsed.some((entry) => !isOpenBloggerPostAction(entry))) {
      log('Blogger high-growth actions_json malformed', { postKey, reason: 'invalid-action-shape', count: parsed.length })
      return []
    }
    return parsed as NotificationAction[]
  } catch {
    log('Blogger high-growth actions_json malformed', { postKey, reason: 'invalid-json' })
    return []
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
    const actions = parseActionsJson(row.actionsJson, (message, fields) => log('warn', message, fields), row.postKey)
    const outcome = await submitPhone(sources, store, row, latest.postId, rendered, actions, now)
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
  // 白名单本轮只读一次；读失败或拿不到时按「无白名单」继续，身份句回退到 raw.displayName / 泛称。
  let whitelistResolved: XBloggerWhitelistResolved | undefined
  let whitelistRead = false
  const whitelistAccountOf = (handle: string) => {
    if (!whitelistRead) {
      whitelistRead = true
      try {
        whitelistResolved = sources.readWhitelist?.()
      } catch (error) {
        whitelistResolved = undefined
        log('warn', 'Blogger high-growth whitelist read failed', {
          marker: 'mi.blogger-growth-push', reason: errorMessage(error)
        })
      }
    }
    if (whitelistResolved === undefined || whitelistResolved.state !== 'ok') return undefined
    const key = handle.trim().toLowerCase()
    return whitelistResolved.accounts.find((account) => account.handle.toLowerCase() === key)
  }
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
      const raw = sources.readRawBloggerPost?.(latest.postId)
      const excerpts = raw !== undefined && raw.textState === 'available' ? bloggerHighGrowthExcerptsOf(raw.text) : undefined
      if (raw !== undefined && raw.url !== latest.url) {
        log('warn', 'Blogger high-growth raw/latest url mismatch', {
          postKey: latest.postKey, rawUrl: raw.url, latestUrl: latest.url
        })
      }
      const actions = bloggerHighGrowthActions(raw?.url ?? latest.url)
      const identity = bloggerHighGrowthIdentityOf({
        handle: latest.handle,
        whitelist: whitelistAccountOf(latest.handle),
        displayName: raw?.displayName
      })
      const rendered = bloggerHighGrowthRendered(identity, speed.speedPerHour, excerpts)
      const claimed = store.claimGrowthPush({
        postKey: latest.postKey, channel, state: 'pending',
        speedPerHour: speed.speedPerHour, ageBand: band.ageBand, thresholdPerHour: band[channel],
        t0ObservedAt: speed.t0ObservedAt, t1ObservedAt: speed.t1ObservedAt,
        renderedJson: JSON.stringify(rendered), actionsJson: JSON.stringify(actions), now
      })
      if (!claimed) continue
      const row = store.growthPushOf(latest.postKey, channel)
      if (row === undefined) continue
      const outcome = await submitPhone(sources, store, row, latest.postId, rendered, actions, now)
      result.phoneSent += outcome.phoneSent
      result.phonePending += outcome.phonePending
      result.phoneFailed += outcome.phoneFailed
    }
  }
  return result
}
