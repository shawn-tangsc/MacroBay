import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import {
  dailySummarySlotKeyOf,
  patrolNeeded,
  summarizeBoardChange,
  worthyTopics
} from '../square-hot-topics/squareHotTopicsPatrol'
import { squareHotTopicsNeedsClassify } from '../square-hot-topics/squareHotTopicsProcessing'

/**
 * #4 高频任务降频（兜底版）：热点 runtime 的四个任务前置判空。
 * 只做当前轮判定，不跨轮攒批、不跨话题合批、不合并 classify/patrol；判据复用既有单一来源。
 */
export type SquareHotTopicsTaskPlan = Readonly<{
  needsClassify: boolean
  needsPatrol: boolean
  needsSummary: boolean
  summarySlotKey?: string
}>

export function squareHotTopicsTaskPlan(input: Readonly<{
  states: readonly SquareHotTopicTopicState[]
  previousTopicUrls: readonly string[]
  now: string
  timeZone: string
  hasDailySummary: (slotKey: string) => boolean
}>): SquareHotTopicsTaskPlan {
  const summarySlotKey = dailySummarySlotKeyOf(input.now, input.timeZone)
  const needsSummary = summarySlotKey !== undefined && !input.hasDailySummary(summarySlotKey)
  return {
    needsClassify: squareHotTopicsNeedsClassify(input.states),
    needsPatrol: patrolNeeded(
      summarizeBoardChange(input.states, input.previousTopicUrls),
      worthyTopics(input.states)
    ),
    needsSummary,
    ...(summarySlotKey === undefined ? {} : { summarySlotKey })
  }
}
