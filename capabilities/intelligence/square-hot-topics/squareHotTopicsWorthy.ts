import type { WorthyTopicItem, WorthyTopicsResult } from '../contracts/postCandidateSource'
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
}>

export function worthyTopicItemsOf(states: readonly SquareHotTopicTopicState[]): readonly WorthyTopicItem[] {
  return states.flatMap((state) => {
    if (state.postWorthy !== true) return []
    if (state.interpretedState !== 'done') return []
    if (typeof state.interpretedAt !== 'string' || state.interpretedAt.trim() === '') return []
    if (typeof state.interpretation !== 'string' || state.interpretation.trim() === '') return []
    return [{
      slug: state.slug,
      topicTag: state.topicTag,
      topicUrl: state.topicUrl,
      rank: state.rank,
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      ...(state.importance === undefined ? {} : { importance: state.importance }),
      ...(state.eventKind === undefined ? {} : { eventKind: state.eventKind }),
      interpretation: state.interpretation,
      ...(state.postReason === undefined ? {} : { postReason: state.postReason }),
      interpretedAt: state.interpretedAt
    }]
  })
}

export function buildWorthyTopicsResult(source: WorthyTopicsSource, now: string): WorthyTopicsResult {
  const latest = source.readLatest(now)
  if (latest === undefined) return { state: 'empty', cause: 'not-captured' }
  const items = worthyTopicItemsOf(source.listTopicStates())
  if (items.length === 0) return { state: 'empty', cause: 'no-worthy' }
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
