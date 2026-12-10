import type { SquareHotTopicsCapture, SquareHotTopicRow } from '../../../contracts/squareHotTopics'

/**
 * 热点线的状态机（用户 2026-12-07 定：热点单开一条线，每个新热点都要申猴分类判断解读）。
 *
 * 这一层**只做搬砖**，不调模型：
 * - 新热点：按话题 slug 与上一版比对，没见过的记 `first_seen_at`、`classify_state=pending`；
 * - 老热点：更新 `last_seen_at` / `seen_count` / `rank_prev` / `discussing_prev`；
 * - 重判：讨论数较首次翻倍、进入前三、排名较上次上升 ≥5 位——满足任一把它放回 `pending`。
 *
 * 「每个话题只判一次（首次出现时判），之后只更新排名与讨论数」是这里的默认；只有上面三条
 * 触发时才重新进待判。身份只认 **slug**，不认标题：页面标题会改，slug 才是同一件事。
 */

export type SquareHotTopicClassifyState = 'pending' | 'classified' | 'failed'
export type SquareHotTopicInterpretedState = 'none' | 'pending' | 'done' | 'failed'

export type SquareHotTopicReclassifyReason = 'discussing-doubled' | 'top-three' | 'rank-up-5'

/** 上一版里一个话题的状态（从库里读出来、已按旧行 NULL 归一过）。 */
export type SquareHotTopicPreviousState = Readonly<{
  slug: string
  /** 上一版的话题名（只用于测试/诊断；身份只认 slug，不拿它当键）。 */
  topicTag?: string
  rank: number
  discussingCount?: number
  firstSeenAt: string
  seenCount: number
  /** 首次出现时的讨论数；「较首次翻倍」只认它。 */
  discussingFirst?: number
  classifyState: SquareHotTopicClassifyState
  importance?: number
  eventKind?: string
  interpretedState: SquareHotTopicInterpretedState
  reasonCode?: string
  /** 分类结果原样（币种/板块/why 等）；下一版替换时原样带过去，不重算。 */
  classificationJson?: string
  /** 已落库的三段解读（含代码前置的身份行）；没有就不出现。 */
  interpretation?: string
  interpretedAt?: string
  postWorthy?: boolean
  postReason?: string
  deepReadAt?: string
}>

/** 规划结果里的一行：当前榜单这一行 + 要落库的状态。 */
export type SquareHotTopicLifecycleRow = Readonly<{
  slug: string
  row: SquareHotTopicRow
  firstSeenAt: string
  lastSeenAt: string
  seenCount: number
  discussingFirst?: number
  rankPrev?: number
  discussingPrev?: number
  classifyState: SquareHotTopicClassifyState
  importance?: number
  eventKind?: string
  interpretedState: SquareHotTopicInterpretedState
  reasonCode?: string
  classificationJson?: string
  interpretation?: string
  interpretedAt?: string
  postWorthy?: boolean
  postReason?: string
  deepReadAt?: string
  /** 只在「重判」组出现：这一轮是哪条判据把它放回待判的。 */
  reclassifyReason?: SquareHotTopicReclassifyReason
}>

export type SquareHotTopicsLifecyclePlan = Readonly<{
  /** 上一版没有的 slug：新热点。 */
  newTopics: readonly SquareHotTopicLifecycleRow[]
  /** 上一版有的 slug：仅更新（含下面重判的那部分）。 */
  updatedTopics: readonly SquareHotTopicLifecycleRow[]
  /** `updatedTopics` 里触发重判的那部分（引用同一批对象）。 */
  reclassifyTopics: readonly SquareHotTopicLifecycleRow[]
}>

/** 从话题链接取 slug（`/hashtag/<slug>`）；取不到返回 `undefined`，不拿标题兜底当身份。 */
export function squareHotTopicSlug(topicUrl: string): string | undefined {
  try {
    const url = new URL(topicUrl, 'https://www.binance.com')
    const parts = url.pathname.split('/').filter(Boolean)
    const index = parts.indexOf('hashtag')
    const slug = index < 0 ? undefined : parts[index + 1]
    return slug === undefined || slug.length === 0 ? undefined : slug
  } catch {
    return undefined
  }
}

export function isSquareHotTopicClassifyState(value: unknown): value is SquareHotTopicClassifyState {
  return value === 'pending' || value === 'classified' || value === 'failed'
}

export function isSquareHotTopicInterpretedState(value: unknown): value is SquareHotTopicInterpretedState {
  return value === 'none' || value === 'pending' || value === 'done' || value === 'failed'
}

/**
 * 输入两版榜单（上一版的逐话题状态 + 本轮抓取），输出新 / 仅更新 / 重判三组。
 *
 * 上一版里消失的话题**不出现在任何组里**：这一层不制造「掉榜」状态，也不改它的 `last_seen`。
 * 它下轮再出现时按「上一版没有」算新热点——这是「只留一份快照」的已知边界。
 */
export function planSquareHotTopicsLifecycle(input: {
  previous: readonly SquareHotTopicPreviousState[]
  current: SquareHotTopicsCapture
}): SquareHotTopicsLifecyclePlan {
  const previousBySlug = new Map(input.previous.map((state) => [state.slug, state]))
  const newTopics: SquareHotTopicLifecycleRow[] = []
  const updatedTopics: SquareHotTopicLifecycleRow[] = []
  const reclassifyTopics: SquareHotTopicLifecycleRow[] = []

  for (const row of input.current.items) {
    // 没有 slug 的行不参与状态机：身份不能猜，标题也不能当键。
    const slug = squareHotTopicSlug(row.topicUrl)
    if (slug === undefined) continue
    const previous = previousBySlug.get(slug)
    if (previous === undefined) {
      newTopics.push({
        slug,
        row,
        firstSeenAt: input.current.capturedAt,
        lastSeenAt: input.current.capturedAt,
        seenCount: 1,
        ...(row.discussingCount === undefined ? {} : { discussingFirst: row.discussingCount }),
        classifyState: 'pending',
        interpretedState: 'none'
      })
      continue
    }

    const discussingFirst = previous.discussingFirst ?? row.discussingCount ?? previous.discussingCount
    const reclassifyReason = reclassifyReasonOf({ previous, row, discussingFirst })
    const updated: SquareHotTopicLifecycleRow = {
      slug,
      row,
      firstSeenAt: previous.firstSeenAt,
      lastSeenAt: input.current.capturedAt,
      seenCount: previous.seenCount + 1,
      ...(discussingFirst === undefined ? {} : { discussingFirst }),
      rankPrev: previous.rank,
      ...(previous.discussingCount === undefined ? {} : { discussingPrev: previous.discussingCount }),
      classifyState: reclassifyReason === undefined ? previous.classifyState : 'pending',
      ...(previous.importance === undefined ? {} : { importance: previous.importance }),
      ...(previous.eventKind === undefined ? {} : { eventKind: previous.eventKind }),
      interpretedState: previous.interpretedState,
      ...(previous.classificationJson === undefined ? {} : { classificationJson: previous.classificationJson }),
      ...(previous.interpretation === undefined ? {} : { interpretation: previous.interpretation }),
      ...(previous.interpretedAt === undefined ? {} : { interpretedAt: previous.interpretedAt }),
      ...(previous.postWorthy === undefined ? {} : { postWorthy: previous.postWorthy }),
      ...(previous.postReason === undefined ? {} : { postReason: previous.postReason }),
      ...(previous.deepReadAt === undefined ? {} : { deepReadAt: previous.deepReadAt }),
      ...(reclassifyReason === undefined
        ? (previous.reasonCode === undefined ? {} : { reasonCode: previous.reasonCode })
        : { reasonCode: `reclassify:${reclassifyReason}`, reclassifyReason })
    }
    updatedTopics.push(updated)
    if (reclassifyReason !== undefined) reclassifyTopics.push(updated)
  }

  return { newTopics, updatedTopics, reclassifyTopics }
}

/**
 * 三条重判判据（用户 2026-12-07 定；满足任一再判一次）。顺序固定，多条同时成立取第一条：
 * 1. 讨论数较**首次**翻倍（`>= 2 × discussingFirst`；首次为 0 时不触发——0 无法翻倍）；
 * 2. 进入前三（上一版不在前三、这一版在前三）；
 * 3. 排名较上次上升 ≥5 位。
 */
function reclassifyReasonOf(input: {
  previous: SquareHotTopicPreviousState
  row: SquareHotTopicRow
  discussingFirst?: number
}): SquareHotTopicReclassifyReason | undefined {
  const first = input.discussingFirst
  const current = input.row.discussingCount
  if (first !== undefined && first > 0 && current !== undefined && current >= first * 2) return 'discussing-doubled'
  if (input.previous.rank > 3 && input.row.rank <= 3) return 'top-three'
  if (input.previous.rank - input.row.rank >= 5) return 'rank-up-5'
  return undefined
}
