import type {
  NewHotTopicsFeed,
  NewHotTopicsQuery,
  PostCandidateSourceNewHotTopicItem
} from '../contracts/postCandidateSource'
import type { SquareHotTopicsNewTopicLedgerRow } from '../contracts/hotTopicsNewArrivalSentences'

/** 新热点读口默认窗口：近 24 小时；上限 50 条（与 worthy 读口同一「既是默认也是上限」的写法）。 */
export const NEW_HOT_TOPICS_DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1_000
export const NEW_HOT_TOPICS_DEFAULT_LIMIT = 50
export const NEW_HOT_TOPICS_MAX_LIMIT = 50

export type NewHotTopicsLedgerSource = Readonly<{
  listNewTopics: () => readonly SquareHotTopicsNewTopicLedgerRow[]
}>

/**
 * 巳蛇读口：**全部**首次抓到的新话题（不看 notified_at、不要求 worthy/解读/分类）。
 * 默认近 24h、按 first_captured_at 新→旧、最多 50 条；读失败/非法 since 显式报 unavailable。
 */
export function buildNewHotTopicsFeed(input: Readonly<{
  rows: readonly SquareHotTopicsNewTopicLedgerRow[]
  query?: NewHotTopicsQuery
  now: string
}>): NewHotTopicsFeed {
  const nowMs = Date.parse(input.now)
  if (!Number.isFinite(nowMs)) return { state: 'unavailable', reason: 'invalid-now' }
  const sinceRaw = input.query?.since
  let sinceMs = nowMs - NEW_HOT_TOPICS_DEFAULT_WINDOW_MS
  if (sinceRaw !== undefined) {
    const parsed = Date.parse(sinceRaw)
    if (!Number.isFinite(parsed)) return { state: 'unavailable', reason: 'invalid-since' }
    sinceMs = parsed
  }
  const requested = typeof input.query?.limit === 'number' && Number.isFinite(input.query.limit)
    ? Math.floor(input.query.limit)
    : NEW_HOT_TOPICS_DEFAULT_LIMIT
  const limit = Math.max(1, Math.min(NEW_HOT_TOPICS_MAX_LIMIT, requested))
  const items: PostCandidateSourceNewHotTopicItem[] = input.rows
    // 巳蛇新热点只放 marketInfo===true 且已 proven+eligible（带 proof）：false/未判/无证明都不返回；不看 notified_at。
    .filter((row) => row.marketInfo === true && row.proof !== undefined && (() => {
      const ms = Date.parse(row.firstCapturedAt)
      return Number.isFinite(ms) && ms >= sinceMs && ms <= nowMs
    })())
    .sort((left, right) => right.firstCapturedAt.localeCompare(left.firstCapturedAt)
      || left.rank - right.rank || left.slug.localeCompare(right.slug))
    .slice(0, limit)
    .map((row) => ({
      slug: row.slug,
      topicTag: row.topicTag,
      topicUrl: row.topicUrl,
      rank: row.rank,
      ...(row.discussingCount === undefined ? {} : { discussingCount: row.discussingCount }),
      firstCapturedAt: row.firstCapturedAt,
      proof: row.proof!
    }))
  if (items.length === 0) return { state: 'empty', cause: 'no-new-topics' }
  return { state: 'available', items }
}

/** 晚绑定读口（热点 store 在运行时装配时建好；未绑定显式报 unavailable，不冒充没有）。 */
let boundReader: ((query?: NewHotTopicsQuery) => NewHotTopicsFeed) | undefined

export function setNewHotTopicsReader(reader: ((query?: NewHotTopicsQuery) => NewHotTopicsFeed) | undefined): void {
  boundReader = reader
}

export function readNewHotTopicsAt(query?: NewHotTopicsQuery): NewHotTopicsFeed {
  if (boundReader === undefined) return { state: 'unavailable', reason: 'new-hot-topics-reader-unwired' }
  try {
    return boundReader(query)
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

export function bindNewHotTopicsReader(source: NewHotTopicsLedgerSource, now: () => string): void {
  setNewHotTopicsReader((query) => buildNewHotTopicsFeed({
    rows: source.listNewTopics(),
    ...(query === undefined ? {} : { query }),
    now: now()
  }))
}
