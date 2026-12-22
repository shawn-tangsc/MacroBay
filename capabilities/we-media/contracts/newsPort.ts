import type { DatabaseSync } from 'node:sqlite'

/**
 * we-media 从**产品侧现有读口**取新闻事实的端口（2026-12-18 W2）。
 *
 * 边界（架构师 §11.4.4 / W4）：能力包不许直读新闻表，也不许 import 产品的新闻模块；
 * 需要「按标题找 itemId」与「取这条新闻的细判读素材」时，走装配期登记进来的这两个函数。
 * 产品的新闻读口将来随 `intelligence` 建包改指 `@capabilities/intelligence`，本端口形状不变。
 */
export type PostNewsMaterialView = Readonly<{
  text: Readonly<Record<string, string>>
  lists: Readonly<Record<string, readonly string[]>>
  numbers: Readonly<Record<string, number>>
  booleans: Readonly<Record<string, boolean>>
  sensitivity?: 'high' | 'medium' | 'low'
  /** 这批素材最近一次判读的时刻（行上 `at` 的最大值）；没有行就没有这个字段。 */
  judgedAt?: string
  failed: readonly Readonly<{ field: string; code: string }>[]
}>

export type PostNewsReadPort = Readonly<{
  /** 按标题＋发布时间（容差内）找唯一 itemId；找不到或不止一条都给 `undefined`。 */
  findItemIdByTitle: (
    db: DatabaseSync,
    input: Readonly<{ title: string; publishedAt: string; toleranceMs?: number }>
  ) => string | undefined
  /** 这条新闻的细判读素材；查不到 `undefined`，读失败抛出去（读不到 ≠ 没有）。 */
  materialsOf: (db: DatabaseSync, itemId: string) => PostNewsMaterialView | undefined
  /** 细判读没生成时的评分判定兜底（成品句子）；没有可用字段给 `undefined`。 */
  fallbackJudgementOf: (db: DatabaseSync, itemId: string) => string | undefined
}>

let currentNewsPort: PostNewsReadPort | undefined

export function registerPostNewsReadPort(port: PostNewsReadPort | undefined): void {
  currentNewsPort = port
}

/** 没登记＝读不到（调用方写 `read-failed` 并说明原因），不编一份假素材。 */
export function currentPostNewsReadPort(): PostNewsReadPort | undefined {
  return currentNewsPort
}
