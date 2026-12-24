import { newsPushGateOf } from '../analysis/analysisNewsPushGate'
import { scoreOf, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import type { WorthyTopicItem } from '../contracts/postCandidateSource'
import { truncateDailyDigestSummary } from '../contracts/newsDailyDigestSentences'
import {
  newsDailyDigestPolicy,
  type DailyDigestBloggerView,
  type DailyDigestBriefingReadResult,
  type DailyDigestHotTopic,
  type DailyDigestNewsItem
} from '../contracts/newsDailyDigest'

/**
 * 每日摘要三组的纯选择（r57 P1；产品 PRD §3.1/§3.2）。
 *
 * 只读投影、不重跑模型、不改写数据：输入是已经判读/落库的行，输出是当日要发的三组条目。
 * 排序、门槛、去重与三态都在这里一处，runner 只负责取数与投递。
 */

export type DailyDigestNewsCandidate = Readonly<{
  itemId: string
  /** 中文标题优先（`title_zh` → 原题）。 */
  title: string
  sourceName: string
  storyKey?: string
  publishedAt: string
  judgedAt: string
  /** 第一问的量级清单（`news_material` 的 interpretation 行）。 */
  magnitude?: NewsMagnitude
  /** 关注相关度（0–10）；画像未启用/未判时缺席。 */
  interestRelevance?: number
}>

export type DailyDigestInterest = Readonly<{ enabled: boolean; threshold: number }>

export type DailyDigestNewsSelection = Readonly<{
  items: readonly DailyDigestNewsItem[]
  /** 卯兔清单读不到（第 3 态）：该期整组不启用。 */
  briefingDisabled: boolean
}>

function timestampOf(primary: string | undefined, fallback?: string): number {
  const primaryMs = primary === undefined ? Number.NaN : Date.parse(primary)
  if (Number.isFinite(primaryMs)) return primaryMs
  const fallbackMs = fallback === undefined ? Number.NaN : Date.parse(fallback)
  return Number.isFinite(fallbackMs) ? fallbackMs : 0
}

/**
 * 今日要闻（≤2）：窗口内判读完成、达到现有推送门槛（`newsPushGateOf`；未判相关度不筛、画像开启时
 * 低相关排除）、且未进当日卯兔简报已列清单的新闻；按量级（清单总分）/时间取前 2。
 * 三态：`available` 排除已列（itemId 与 storyKey）；`none` 不去重；`unavailable` 整组不启用。
 * 同一 `storyKey` 只出一次（同一件事不两处重复）。
 */
export function selectDailyDigestNews(input: Readonly<{
  candidates: readonly DailyDigestNewsCandidate[]
  interest: DailyDigestInterest
  briefing: DailyDigestBriefingReadResult
  /** 当日卯兔已列 itemId 对应的 storyKey（按事件键核对）；取不到就不带。 */
  listedStoryKeys?: readonly string[]
}>): DailyDigestNewsSelection {
  if (input.briefing.state === 'unavailable') return { items: [], briefingDisabled: true }
  const listedIds = input.briefing.state === 'available' ? new Set(input.briefing.itemIds) : new Set<string>()
  const listedStoryKeys = new Set(input.listedStoryKeys ?? [])
  const interestGate = input.interest.enabled ? { threshold: input.interest.threshold } : undefined
  const eligible = input.candidates.filter((candidate) => {
    if (listedIds.has(candidate.itemId)) return false
    if (candidate.storyKey !== undefined && listedStoryKeys.has(candidate.storyKey)) return false
    if (candidate.title.trim().length === 0 || candidate.sourceName.trim().length === 0) return false
    const gate = newsPushGateOf(candidate.magnitude, interestGate === undefined ? undefined : {
      ...(candidate.interestRelevance === undefined ? {} : { relevance: candidate.interestRelevance }),
      threshold: interestGate.threshold
    })
    return gate.push
  })
  const sorted = [...eligible].sort((left, right) => {
    const scoreDelta = (scoreOf(right.magnitude) ?? -1) - (scoreOf(left.magnitude) ?? -1)
    if (scoreDelta !== 0) return scoreDelta
    const timeDelta = timestampOf(right.publishedAt, right.judgedAt) - timestampOf(left.publishedAt, left.judgedAt)
    if (timeDelta !== 0) return timeDelta
    return left.itemId.localeCompare(right.itemId)
  })
  const items: DailyDigestNewsItem[] = []
  const seenItems = new Set<string>()
  const seenStories = new Set<string>()
  for (const candidate of sorted) {
    if (items.length >= newsDailyDigestPolicy.groupMaxItems) break
    if (seenItems.has(candidate.itemId)) continue
    if (candidate.storyKey !== undefined && seenStories.has(candidate.storyKey)) continue
    seenItems.add(candidate.itemId)
    if (candidate.storyKey !== undefined) seenStories.add(candidate.storyKey)
    items.push({
      itemId: candidate.itemId,
      title: candidate.title.trim(),
      sourceName: candidate.sourceName.trim()
    })
  }
  return { items, briefingDisabled: false }
}

/**
 * 今日热点（≤2）：窗口内判为 worthy（`postWorthy=true` 且解读完成、`marketInfo=true`，
 * 由 worthy 读口先筛）的热点；按重要性（高→低）/排名（前→后）取前 2。
 */
export function selectDailyDigestHotTopics(input: Readonly<{
  worthy: readonly WorthyTopicItem[]
  windowStart: string
  windowEnd: string
}>): readonly DailyDigestHotTopic[] {
  const start = Date.parse(input.windowStart)
  const end = Date.parse(input.windowEnd)
  const valid = input.worthy.flatMap((topic) => {
    const interpreted = topic.interpretedAt === undefined ? Number.NaN : Date.parse(topic.interpretedAt)
    if (!Number.isFinite(interpreted) || !Number.isFinite(start) || !Number.isFinite(end)) return []
    if (interpreted < start || interpreted > end) return []
    const tag = topic.topicTag.trim()
    if (tag.length === 0 || !Number.isFinite(topic.rank)) return []
    return [{ topic, tag }]
  })
  valid.sort((left, right) => {
    const importanceDelta = (right.topic.importance ?? -1) - (left.topic.importance ?? -1)
    if (importanceDelta !== 0) return importanceDelta
    if (left.topic.rank !== right.topic.rank) return left.topic.rank - right.topic.rank
    return left.topic.slug.localeCompare(right.topic.slug)
  })
  return valid.slice(0, newsDailyDigestPolicy.groupMaxItems).map(({ topic, tag }) => {
    const reason = topic.postReason?.trim()
    return {
      slug: topic.slug,
      tag,
      rank: topic.rank,
      ...(typeof topic.discussingCount === 'number' && Number.isFinite(topic.discussingCount) && topic.discussingCount >= 0
        ? { views: topic.discussingCount }
        : {}),
      ...(reason !== undefined && reason.length > 0 ? { reason } : {})
    }
  })
}

export type DailyDigestBloggerLeadCandidate = Readonly<{
  statusId: string
  handle: string
  /** lead 判定的 reason 原样（缺席才用原帖正文前 60 字）。 */
  reason?: string
  postText?: string
  /** 原帖发布时间（新→旧排序）。 */
  postedAt: string
  /** 墨尾判定的时刻（窗口按它筛）。 */
  judgedAt: string
}>

/**
 * 博主观点（≤2）：窗口内墨尾判为「可能影响价格交易」（`x-post` lead）的博主帖；
 * 按原帖发布时间新→旧取前 2；一句话优先 lead 的 reason，缺则原帖正文前 60 字（超出加 …）。
 */
export function selectDailyDigestBloggerViews(input: Readonly<{
  leads: readonly DailyDigestBloggerLeadCandidate[]
  windowStart: string
  windowEnd: string
}>): readonly DailyDigestBloggerView[] {
  const start = Date.parse(input.windowStart)
  const end = Date.parse(input.windowEnd)
  const inWindow = input.leads.filter((lead) => {
    const judged = Date.parse(lead.judgedAt)
    return Number.isFinite(judged) && Number.isFinite(start) && Number.isFinite(end) && judged >= start && judged <= end
  })
  const sorted = [...inWindow].sort((left, right) => {
    const timeDelta = timestampOf(right.postedAt, right.judgedAt) - timestampOf(left.postedAt, left.judgedAt)
    if (timeDelta !== 0) return timeDelta
    return left.statusId.localeCompare(right.statusId)
  })
  const items: DailyDigestBloggerView[] = []
  const seen = new Set<string>()
  for (const lead of sorted) {
    if (items.length >= newsDailyDigestPolicy.groupMaxItems) break
    if (seen.has(lead.statusId)) continue
    const handle = lead.handle.replace(/^@+/u, '').trim()
    const reason = lead.reason?.trim() ?? ''
    const summary = reason.length > 0
      ? truncateDailyDigestSummary(reason)
      : truncateDailyDigestSummary(lead.postText ?? '')
    if (handle.length === 0 || summary.length === 0) continue
    seen.add(lead.statusId)
    items.push({ statusId: lead.statusId, handle, summary })
  }
  return items
}
