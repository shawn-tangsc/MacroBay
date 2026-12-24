import type { NotificationSubmitOutcome } from '@platform/notifications/contracts/notificationContracts'

import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import {
  newsDailyDigestPolicy,
  type DailyDigestBriefingReadResult,
  type DailyDigestContent,
  type DailyDigestCounts
} from '../contracts/newsDailyDigest'
import { renderNewsDailyDigest } from '../contracts/newsDailyDigestSentences'
import { EMPTY_NEWS_INTEREST_PROFILE, type NewsInterestProfile } from '../contracts/newsInterestProfile'
import type { NewsDailyDigestRecord } from '../store/newsDailyDigestStore'
import {
  clean,
  collectBloggerLeads,
  collectNewsCandidates,
  localDateTimeOf,
  readBriefingListedNewsSafely
} from './newsDailyDigestCollect'
import {
  selectDailyDigestBloggerViews,
  selectDailyDigestHotTopics,
  selectDailyDigestNews
} from './newsDailyDigestContent'
import type {
  NewsDailyDigestFailedReason,
  NewsDailyDigestRunResult,
  NewsDailyDigestSources,
  NewsDailyDigestTrigger
} from './newsDailyDigestRunTypes'

/**
 * 每日「申猴情报摘要」的运行器（r57 P1；产品 PRD §三）。
 *
 * 只读投影：新闻取 `news_material` 的 interpretation 行 + `news_sentiment` 标题/来源/发布时间；
 * 热点取 worthy 读口；博主帖取 lead 判定记录 + 交接记录。**不重跑模型判断**。
 * 投递走平台 notifications（`rendered` 成品句，中英各一份）；不新建通道、不直推。
 * 幂等：`(localDate, timeZone)` 已有记录（sent/skipped/failed）就不再生成或重发。
 */
export { localDateTimeOf, readBriefingListedNewsSafely } from './newsDailyDigestCollect'
export type {
  NewsDailyDigestFailedReason,
  NewsDailyDigestRunResult,
  NewsDailyDigestSources,
  NewsDailyDigestTrigger,
  NewsSentimentDigestHead
} from './newsDailyDigestRunTypes'

const inFlight = new Set<string>()

function emitLog(
  sources: NewsDailyDigestSources,
  level: 'info' | 'warn',
  message: string,
  fields: Readonly<Record<string, unknown>>
): void {
  sources.log?.(level, message, { marker: 'mi.monkey-daily-digest', ...fields })
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'Error'
}

/**
 * 跑一期。`trigger` 只进日志（`scheduled` / `catch-up`），不改内容与幂等口径。
 * 取数异常按组降级（一组读不到不拖垮另两组）；存储不可用时不发，避免重复。
 */
export async function runNewsDailyDigest(
  sources: NewsDailyDigestSources,
  options: Readonly<{ trigger?: NewsDailyDigestTrigger }> = {}
): Promise<NewsDailyDigestRunResult> {
  const trigger = options.trigger ?? 'scheduled'
  let timeZone: string
  try {
    timeZone = sources.getTimeZone()
  } catch {
    emitLog(sources, 'warn', 'Monkey daily digest skipped', { trigger, state: 'failed', reasonCode: 'invalid-time' })
    return { state: 'failed', timeZone: 'unknown', reasonCode: 'invalid-time' }
  }
  const now = sources.now()
  const local = localDateTimeOf(now, timeZone)
  if (local === undefined) {
    emitLog(sources, 'warn', 'Monkey daily digest skipped', { trigger, timeZone, state: 'failed', reasonCode: 'invalid-time' })
    return { state: 'failed', timeZone, reasonCode: 'invalid-time' }
  }
  const localDate = local.date
  const key = `${localDate}\u0000${timeZone}`
  if (inFlight.has(key)) return { state: 'skipped', localDate, timeZone, reasonCode: 'in-progress' }
  inFlight.add(key)
  try {
    let existing: NewsDailyDigestRecord | undefined
    try {
      existing = sources.store.get(localDate, timeZone)
    } catch {
      emitLog(sources, 'warn', 'Monkey daily digest skipped', {
        trigger, localDate, timeZone, state: 'failed', reasonCode: 'store-unavailable'
      })
      return { state: 'failed', localDate, timeZone, reasonCode: 'store-unavailable' }
    }
    if (existing !== undefined) {
      emitLog(sources, 'info', 'Monkey daily digest already handled', {
        trigger, localDate, timeZone, state: 'already-handled', priorState: existing.state
      })
      return { state: 'already-handled', localDate, timeZone, record: existing }
    }

    const windowEnd = now
    const windowStart = new Date(Date.parse(now) - newsDailyDigestPolicy.windowMs).toISOString()

    let candidates: ReturnType<typeof collectNewsCandidates> = []
    try {
      candidates = collectNewsCandidates(sources, windowStart, windowEnd)
    } catch (error) {
      emitLog(sources, 'warn', 'Monkey daily digest news read failed', {
        trigger, localDate, timeZone, state: 'degraded', reason: errorName(error)
      })
    }
    let briefing: DailyDigestBriefingReadResult
    let briefingState: 'available' | 'none' | 'unavailable' | 'skipped-no-news'
    if (candidates.length === 0) {
      briefing = { state: 'none', date: localDate, readAt: now }
      briefingState = 'skipped-no-news'
    } else {
      briefing = await readBriefingListedNewsSafely(
        sources.readBriefingListedNews,
        { date: localDate },
        sources.briefingReadTimeoutMs ?? newsDailyDigestPolicy.briefingReadTimeoutMs,
        sources.now
      )
      briefingState = briefing.state
    }
    const listedStoryKeys = briefing.state === 'available'
      ? briefing.itemIds.flatMap((itemId) => {
        try {
          const storyKey = clean(sources.sentimentOf(itemId)?.storyKey)
          return storyKey === undefined ? [] : [storyKey]
        } catch {
          return []
        }
      })
      : []
    let interestProfile: NewsInterestProfile = EMPTY_NEWS_INTEREST_PROFILE
    try {
      interestProfile = sources.readInterestProfile()
    } catch (error) {
      // 读取失败 ≠ 空画像：记内部日志（带具体失败原因），本次按「未启用相关度过滤」照常出摘要
      // （不丢新闻、不筛）；不得静默降级成「空画像 = 关闭」。
      interestProfile = EMPTY_NEWS_INTEREST_PROFILE
      emitLog(sources, 'warn', 'Monkey daily digest interest profile read failed', {
        trigger,
        localDate,
        timeZone,
        state: 'degraded',
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
    const newsSelection = selectDailyDigestNews({
      candidates,
      interest: {
        enabled: interestProfile.enabled === true && interestProfile.topics.length > 0,
        threshold: interestProfile.threshold
      },
      briefing,
      listedStoryKeys
    })

    let hotTopics: DailyDigestContent['hotTopics'] = []
    let worthyState = 'unavailable'
    try {
      const worthy = sources.readWorthyTopics(now)
      worthyState = worthy.state
      if (worthy.state === 'available') {
        hotTopics = selectDailyDigestHotTopics({ worthy: worthy.items, windowStart, windowEnd })
      }
    } catch (error) {
      emitLog(sources, 'warn', 'Monkey daily digest hot topics read failed', {
        trigger, localDate, timeZone, state: 'degraded', reason: errorName(error)
      })
    }

    let bloggerViews: DailyDigestContent['bloggerViews'] = []
    try {
      const leads = collectBloggerLeads(sources, windowStart, windowEnd)
      bloggerViews = selectDailyDigestBloggerViews({ leads, windowStart, windowEnd })
    } catch (error) {
      emitLog(sources, 'warn', 'Monkey daily digest blogger leads read failed', {
        trigger, localDate, timeZone, state: 'degraded', reason: errorName(error)
      })
    }

    const content: DailyDigestContent = { news: newsSelection.items, hotTopics, bloggerViews }
    const counts: DailyDigestCounts = {
      news: content.news.length,
      hotTopics: content.hotTopics.length,
      bloggerViews: content.bloggerViews.length
    }
    const diagnostic = {
      trigger,
      localDate,
      timeZone,
      briefingState,
      briefingDisabled: newsSelection.briefingDisabled,
      worthyState,
      counts
    }
    if (counts.news + counts.hotTopics + counts.bloggerViews === 0) {
      const record: NewsDailyDigestRecord = {
        localDate,
        timeZone,
        state: 'skipped',
        reasonCode: 'no-content',
        counts,
        generatedAt: now,
        updatedAt: now
      }
      try {
        sources.store.record(record)
      } catch {
        emitLog(sources, 'warn', 'Monkey daily digest skipped (store unavailable)', {
          ...diagnostic, state: 'failed', reasonCode: 'store-unavailable'
        })
        return { state: 'failed', localDate, timeZone, reasonCode: 'store-unavailable' }
      }
      emitLog(sources, 'info', 'Monkey daily digest skipped', { ...diagnostic, state: 'skipped', reasonCode: 'no-content' })
      return { state: 'skipped', localDate, timeZone, reasonCode: 'no-content' }
    }

    const zh = renderNewsDailyDigest(content, 'zh-CN')
    const en = renderNewsDailyDigest(content, 'en-US')
    if (zh === undefined || en === undefined) {
      return failRecord(sources, {
        localDate, timeZone, state: 'failed', reasonCode: 'render-failed', counts, generatedAt: now, updatedAt: now
      }, diagnostic)
    }
    if (sources.submitNotification === undefined) {
      return failRecord(sources, {
        localDate, timeZone, state: 'failed', reasonCode: 'submit-unavailable', counts, generatedAt: now, updatedAt: now
      }, diagnostic)
    }

    let outcome: NotificationSubmitOutcome
    try {
      outcome = await sources.submitNotification({
        eventTypeId: INTELLIGENCE_NOTIFICATION_EVENT_IDS.monkeyDailyDigest,
        dedupeVars: { builder: 'template', vars: { localDate } },
        rendered: { 'zh-CN': zh, 'en-US': en },
        actions: [],
        occurredAt: now
      })
    } catch (error) {
      return failRecord(sources, {
        localDate, timeZone, state: 'failed', reasonCode: 'submit-failed', counts, generatedAt: now, updatedAt: now
      }, { ...diagnostic, reason: errorName(error) })
    }

    if (outcome.kind === 'accepted' || outcome.kind === 'merged') {
      const record: NewsDailyDigestRecord = {
        localDate,
        timeZone,
        state: 'sent',
        notificationRecordId: outcome.recordId,
        counts,
        generatedAt: now,
        updatedAt: now
      }
      try {
        sources.store.record(record)
      } catch {
        // 通知已发出；记录写失败只留痕，不改写「这一期已提交」的事实。
        emitLog(sources, 'warn', 'Monkey daily digest record write failed', {
          ...diagnostic, state: 'sent', recordId: outcome.recordId
        })
      }
      emitLog(sources, 'info', 'Monkey daily digest sent', {
        ...diagnostic, state: 'sent', outcomeKind: outcome.kind, recordId: outcome.recordId
      })
      return { state: 'sent', localDate, timeZone, recordId: outcome.recordId, counts }
    }
    const rejectedReason = 'reason' in outcome && typeof outcome.reason === 'string' ? outcome.reason : outcome.kind
    return failRecord(sources, {
      localDate, timeZone, state: 'failed', reasonCode: 'submit-rejected', counts, generatedAt: now, updatedAt: now
    }, { ...diagnostic, outcomeKind: outcome.kind, rejectedReason })
  } finally {
    inFlight.delete(key)
  }
}

function failRecord(
  sources: NewsDailyDigestSources,
  record: NewsDailyDigestRecord,
  diagnostic: Readonly<Record<string, unknown>>
): NewsDailyDigestRunResult {
  try {
    sources.store.record(record)
  } catch {
    // 记录写不进去也把失败原因报出去；下一轮由平台去重键兜底，不重复推。
  }
  emitLog(sources, 'warn', 'Monkey daily digest failed', {
    ...diagnostic,
    localDate: record.localDate,
    timeZone: record.timeZone,
    state: 'failed',
    reasonCode: record.reasonCode
  })
  return {
    state: 'failed',
    localDate: record.localDate,
    timeZone: record.timeZone,
    reasonCode: record.reasonCode as NewsDailyDigestFailedReason
  }
}
