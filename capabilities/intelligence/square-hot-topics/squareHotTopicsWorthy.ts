import type {
  HotTopicBoardItem,
  HotTopicBoardResult,
  WorthyTopicItem,
  WorthyTopicsResult
} from '../contracts/postCandidateSource'
import { hotTopicMomentumOf } from './squareHotTopicsPatrol'
import { marketInfoOfClassification } from '../contracts/squareHotTopics'
import type { HotTopicProof } from '../contracts/hotTopicProof'
import type { SquareHotTopicTopicState, SquareHotTopicsLatest } from './squareHotTopicsStore'

/**
 * 「热点 worthy → 巳蛇候选池」的只读判定（§9.6，2026-12-24）。
 *
 * 只出申猴已判 `postWorthy === true` 且解读完成（`interpretedState='done'`、`interpretedAt`
 * 有值、`interpretation` 非空）的话题——缺哪一项都不出，不拿半条补上。
 * `stale` 照实返回（旧榜仍给 items，由读方跳过），这里不改写成空或错误。
 */
export type WorthyTopicsSource = Readonly<{
  readLatest: (now: string) => SquareHotTopicsLatest | undefined
  listTopicStates: () => readonly SquareHotTopicTopicState[]
  /** #85：按 slug 取已 proven 的数据证明（无证明旧的条目不造；补写时保留证明）。 */
  proofOf?: (slug: string) => HotTopicProof | undefined
  /** #85：该 proof 是否 proven+eligible（仅新候选 submit 需要；既有候选补写不看）。 */
  proofEligibleOf?: (slug: string) => boolean | undefined
}>

export function worthyTopicItemsOf(
  states: readonly SquareHotTopicTopicState[],
  proofOf?: (slug: string) => HotTopicProof | undefined,
  proofEligibleOf?: (slug: string) => boolean | undefined
): readonly WorthyTopicItem[] {
  return states.flatMap((state) => {
    // 产品 §十九（2026-12-24）：只返回有市场信息的话题；false（教程/活动/新手科普）与未判都不返回。
    if (marketInfoOfClassification(state.classificationJson) !== true) return []
    if (state.postWorthy !== true) return []
    if (state.interpretedState !== 'done') return []
    if (typeof state.interpretedAt !== 'string' || state.interpretedAt.trim() === '') return []
    if (typeof state.interpretation !== 'string' || state.interpretation.trim() === '') return []
    const proof = proofOf?.(state.slug)
    const proofEligible = proof === undefined ? undefined : proofEligibleOf?.(state.slug)
    return [{
      slug: state.slug,
      topicTag: state.topicTag,
      topicUrl: state.topicUrl,
      rank: state.rank,
      ...hotTopicMomentumOf(state),
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      ...(state.importance === undefined ? {} : { importance: state.importance }),
      ...(state.eventKind === undefined ? {} : { eventKind: state.eventKind }),
      interpretation: state.interpretation,
      ...(state.postReason === undefined ? {} : { postReason: state.postReason }),
      interpretedAt: state.interpretedAt,
      ...(proof === undefined ? {} : { proof }),
      ...(proofEligible === undefined ? {} : { proofEligible: proofEligible === true })
    }]
  })
}

export function buildWorthyTopicsResult(source: WorthyTopicsSource, now: string): WorthyTopicsResult {
  const latest = source.readLatest(now)
  if (latest === undefined) return { state: 'empty', cause: 'not-captured' }
  const items = worthyTopicItemsOf(source.listTopicStates(), source.proofOf, source.proofEligibleOf)
  if (items.length === 0) return { state: 'empty', cause: 'no-worthy' }
  return { state: 'available', capturedAt: latest.capture.capturedAt, stale: latest.stale, items }
}

/**
 * 当前榜只读（§9.11，2026-12-24）：当前榜**有市场信息的话题**（`marketInfo === true`；false 与未判都不返回），
 * 不只 worthy（便于核对某条候选的话题还在不在榜），保留原榜 rank，不重编号。
 * 每条带势能字段 + `postWorthy?/postReason?/interpretedAt?`，不带 `interpretation` 全文；不读 `notified_at`。
 * 没抓到过 → `empty / not-captured`；有榜但全被过滤 → 仍是 `available`（`items: []`、`capturedAt` 保留）；
 * `stale` 沿用库层 90 分钟阈值照实返回。
 */
export function buildHotTopicBoardResult(source: WorthyTopicsSource, now: string): HotTopicBoardResult {
  const latest = source.readLatest(now)
  if (latest === undefined) return { state: 'empty', cause: 'not-captured' }
  const items: HotTopicBoardItem[] = source.listTopicStates()
    .filter((state) => marketInfoOfClassification(state.classificationJson) === true)
    .map((state) => {
    const momentum = hotTopicMomentumOf(state)
    return {
      slug: state.slug,
      topicTag: state.topicTag,
      topicUrl: state.topicUrl,
      rank: state.rank,
      ...(momentum.rankPrev === undefined ? {} : { rankPrev: momentum.rankPrev }),
      ...(momentum.rankDelta === undefined ? {} : { rankDelta: momentum.rankDelta }),
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      ...(momentum.discussingPrev === undefined ? {} : { discussingPrev: momentum.discussingPrev }),
      ...(momentum.discussingDelta === undefined ? {} : { discussingDelta: momentum.discussingDelta }),
      seenCount: momentum.seenCount,
      newlyListed: momentum.newlyListed,
      rising: momentum.rising,
      ...(state.importance === undefined ? {} : { importance: state.importance }),
      ...(state.eventKind === undefined ? {} : { eventKind: state.eventKind }),
      ...(state.postWorthy === undefined ? {} : { postWorthy: state.postWorthy }),
      ...(state.postReason === undefined ? {} : { postReason: state.postReason }),
      ...(state.interpretedAt === undefined ? {} : { interpretedAt: state.interpretedAt })
    }
  })
  return { state: 'available', capturedAt: latest.capture.capturedAt, stale: latest.stale, items }
}

/** 晚绑定的读口：热点库由运行时装配时建好、这里才绑上；没绑上不当成「没有 worthy」。 */
let boundReader: ((now: string) => WorthyTopicsResult) | undefined

export function setWorthyTopicsReader(reader: ((now: string) => WorthyTopicsResult) | undefined): void {
  boundReader = reader
}

export function readWorthyTopicsAt(now: string): WorthyTopicsResult {
  const reader = boundReader
  if (reader === undefined) return { state: 'unavailable', reason: 'worthy-topics-reader-unwired' }
  try {
    return reader(now)
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

/** 晚绑定的当前榜读口（与 worthy 同一份热点库；未绑上/读库失败都报 unavailable，不画成空）。 */
let boundBoardReader: ((now: string) => HotTopicBoardResult) | undefined

export function setHotTopicBoardReader(reader: ((now: string) => HotTopicBoardResult) | undefined): void {
  boundBoardReader = reader
}

export function readHotTopicBoardAt(now: string): HotTopicBoardResult {
  const reader = boundBoardReader
  if (reader === undefined) return { state: 'unavailable', reason: 'hot-topic-board-reader-unwired' }
  try {
    return reader(now)
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}
