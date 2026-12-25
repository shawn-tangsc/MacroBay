import { deservesPosting } from '../contracts/squareHotTopicsPatrol'
import { marketInfoOfClassification, type HotTopicMomentum } from '../contracts/squareHotTopics'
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

/** 首次上榜，或没有上一轮可比读数（seenCount<=1 / 无 discussingPrev 与 rankPrev）。 */
function isFirstSighting(state: SquareHotTopicTopicState): boolean {
  return state.seenCount <= 1 || (state.discussingPrev === undefined && state.rankPrev === undefined)
}

/**
 * 上升期（用户 2026-12-24 定：新上榜 / 首次抓到算上升）：
 * - 新进榜或没有上一轮可比读数 → 上升；
 * - 有上轮后：浏览数较上一轮涨 50% 以上，或名次比上一轮前进 3 名以上。
 * 注意字段名沿用 `discussingCount`，2026-12-24 起页面给的是「次浏览」（浏览数/热度读数）。
 */
export function isRisingTopic(state: SquareHotTopicTopicState): boolean {
  if (isFirstSighting(state)) return true
  const countUp = state.discussingCount !== undefined
    && state.discussingPrev !== undefined
    && state.discussingPrev > 0
    && state.discussingCount >= state.discussingPrev * 1.5
  const rankUp = state.rankPrev !== undefined && state.rank <= state.rankPrev - 3
  return countUp || rankUp
}

/**
 * 热点势能信号（§9.11，2026-12-24）：从当前榜状态里的上轮读数算变化，供 worthy 读口与当前榜读口带出。
 * 缺的原始值（`rankPrev` / `discussingPrev` / `discussingCount`）就不出现对应字段，不补 0、不猜变化。
 */
export function hotTopicMomentumOf(state: SquareHotTopicTopicState): HotTopicMomentum {
  return {
    seenCount: state.seenCount,
    firstSeenAt: state.firstSeenAt,
    lastSeenAt: state.lastSeenAt,
    ...(state.rankPrev === undefined ? {} : { rankPrev: state.rankPrev, rankDelta: state.rankPrev - state.rank }),
    ...(state.discussingPrev === undefined ? {} : { discussingPrev: state.discussingPrev }),
    ...(state.discussingPrev !== undefined && state.discussingCount !== undefined
      ? { discussingDelta: state.discussingCount - state.discussingPrev }
      : {}),
    newlyListed: state.seenCount === 1,
    rising: isRisingTopic(state)
  }
}

export function summarizeBoardChange(
  current: readonly SquareHotTopicTopicState[],
  previousUrls: readonly string[]
): SquareHotTopicsBoardChange {
  const currentUrls = new Set(current.map((state) => state.topicUrl))
  const newTopics = current.filter((state) => state.seenCount === 1).map((state) => state.slug)
  const surges = current
    .filter((state) => state.seenCount > 1 && !isFirstSighting(state) && isRisingTopic(state))
    .map((state) => state.slug)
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
  return current.filter((state) =>
    (state.importance ?? 0) >= 3 && marketInfoOfClassification(state.classificationJson) === true
  )
}

/**
 * 无用热点（2026-12-24 用户报「新人宝典」）：青尾分类判 `marketInfo === false` 的话题——
 * 教程 / 活动 / 推广 / 新手科普等没有市场信息。只认明确 false；字段缺席（未判）不筛，不猜。
 */
export function isUselessHotTopic(state: SquareHotTopicTopicState): boolean {
  return marketInfoOfClassification(state.classificationJson) === false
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
  // 只有 marketInfo === true 才算；false（教程/活动/新手科普）与未判都不算 worthy/值得发帖（产品 2026-12-24）。
  if (marketInfoOfClassification(state.classificationJson) !== true) return false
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

export function localDateOf(now: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(now))
}

/** 每日综述的库键 `YYYY-MM-DDTslot`；非 08/12/18 时段前半小时返回 undefined。 */
export function dailySummarySlotKeyOf(now: string, timeZone: string): string | undefined {
  const slot = dailySummarySlotOf(now, timeZone)
  return slot === undefined ? undefined : `${localDateOf(now, timeZone)}T${slot}`
}
