/**
 * 「值得发帖」的唯一判据（用户 2026-12-10）。热点库与发帖线都 import 这一份，禁止各写一份。
 *
 * 条件：本地判读「值得深读」+ 重要性过线 + 市场影响为「是」+ 处在上升期（讨论数或名次在升）。
 * 市场影响只用于对外判断，不参与重要性——两个维度分开。
 */
export type SquareHotTopicPostingInput = Readonly<{
  deepRead: boolean
  importance: number
  marketImpact: boolean
  /** 讨论数较上一轮明显上升，或名次在升。 */
  rising: boolean
}>

/** 重要性过线：与热点线「≥3 才深读」同一条刻度。 */
export const SQUARE_HOT_TOPICS_POSTING_IMPORTANCE_FLOOR = 3

export function deservesPosting(input: SquareHotTopicPostingInput): boolean {
  return input.deepRead
    && Number.isInteger(input.importance)
    && input.importance >= SQUARE_HOT_TOPICS_POSTING_IMPORTANCE_FLOOR
    && input.marketImpact
    && input.rising
}
