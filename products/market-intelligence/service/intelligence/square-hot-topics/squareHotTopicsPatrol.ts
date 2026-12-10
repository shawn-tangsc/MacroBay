import { deservesPosting } from '../../../contracts/squareHotTopicsPatrol'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'

/**
 * 热点巡榜（用户 2026-12-09）：脚本每轮先算榜单变化摘要；只有「有变化」或「有值得深读的话题」
 * 才叫申猴（无变化轮只落摘要，不调模型，避免空转烧 token）。申猴一轮只调一次。
 */
export type SquareHotTopicsBoardChange = Readonly<{
  newTopics: readonly string[]
  dropped: readonly string[]
  surges: readonly string[]
  changed: boolean
}>

/** 讨论数较上一轮涨 50% 以上，或名次比上一轮前进 3 名以上。 */
export function isRisingTopic(state: SquareHotTopicTopicState): boolean {
  const countUp = state.discussingCount !== undefined
    && state.discussingPrev !== undefined
    && state.discussingPrev > 0
    && state.discussingCount >= state.discussingPrev * 1.5
  const rankUp = state.rankPrev !== undefined && state.rank <= state.rankPrev - 3
  return countUp || rankUp
}

export function summarizeBoardChange(
  current: readonly SquareHotTopicTopicState[],
  previousUrls: readonly string[]
): SquareHotTopicsBoardChange {
  const currentUrls = new Set(current.map((state) => state.topicUrl))
  const newTopics = current.filter((state) => state.seenCount === 1).map((state) => state.slug)
  const surges = current.filter((state) => state.seenCount > 1 && isRisingTopic(state)).map((state) => state.slug)
  const dropped = previousUrls.filter((url) => !currentUrls.has(url))
  return {
    newTopics,
    dropped,
    surges,
    changed: newTopics.length > 0 || dropped.length > 0 || surges.length > 0
  }
}

/** 值得深读：本地判读重要性 ≥3（与「重要性和市场影响都过线」同一刻度）。 */
export function worthyTopics(current: readonly SquareHotTopicTopicState[]): readonly SquareHotTopicTopicState[] {
  return current.filter((state) => (state.importance ?? 0) >= 3)
}

/** 没有变化、也没有值得深读的话题 → 这一轮不叫申猴。 */
export function patrolNeeded(
  change: SquareHotTopicsBoardChange,
  worthy: readonly SquareHotTopicTopicState[]
): boolean {
  return change.changed || worthy.length > 0
}

/** 「值得发帖」的单一判据：读契约里的 deservesPosting，这里只负责从话题状态取四个输入。 */
export function deservesPostingOf(state: SquareHotTopicTopicState): boolean {
  let marketImpact = false
  let deepRead = false
  try {
    const classification = JSON.parse(state.classificationJson ?? '{}') as { marketImpact?: unknown; deepRead?: unknown }
    marketImpact = classification.marketImpact === true
    deepRead = classification.deepRead === true
  } catch {
    // 旧行没有分类 JSON 或坏了：字段缺席，按 false 处理，不猜。
  }
  const importance = state.importance ?? 0
  return deservesPosting({
    deepRead: deepRead || importance >= 3,
    importance,
    marketImpact,
    rising: isRisingTopic(state)
  })
}

export const SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS = ['08:00', '12:00', '18:00'] as const
export type SquareHotTopicsDailySummarySlot = (typeof SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS)[number]

/**
 * 每日三次综述的时段判定（读者时区）：8/12/18 点各一次。
 * 30 分钟一轮的作业在 :00 与 :30 都会跑，只在 :00–:29 认这个时段，避免同一时段综述两次。
 */
export function dailySummarySlotOf(now: string, timeZone: string): SquareHotTopicsDailySummarySlot | undefined {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(now))
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value)
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute >= 30) return undefined
  const slot = `${String(hour).padStart(2, '0')}:00`
  return (SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS as readonly string[]).includes(slot)
    ? slot as SquareHotTopicsDailySummarySlot
    : undefined
}
