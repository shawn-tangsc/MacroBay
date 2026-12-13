import type { NewsSentimentStore } from './newsSentimentStore'
import type { NewsMagnitude } from './newsSentimentMagnitude'

/**
 * 「按新闻取量级」的只读读口（2026-12-13，第 B 步）。
 *
 * **store 作入参**，不用模块级可变量：模块级一旦 set 一次，测试之间会串库，
 * 装配根也多一个隐式依赖。
 *
 * 三条硬规矩：
 * 1. 取不到 → `undefined`，**不读 `strength`、不把 strength 换算成量级**（旧口径已作废，
 *    两套数字混用比没有更糟）；
 * 2. 只有老 `strength` 的行 / 空 `{}` / 坏 JSON → 一律 `undefined`；
 * 3. 只读：不写库、不触发拉取、不自己建连接。
 *
 * 入参形状与 `analysis/analysisLineRegistry.ts:109` 的端口逐字一致，差一个字段那边就接不上。
 */
export type NewsMagnitudeQuery = Readonly<{ eventGroupId: string; itemId?: string }>

export type NewsMagnitudeStore = Pick<NewsSentimentStore, 'getNewestSentiment'>

/**
 * @param store 评分库只读面（装配根手里的那个实例）
 * @param input `{ eventGroupId, itemId? }`：评分库按 itemId 取；只给 eventGroupId 时返回 undefined，不猜
 */
export function readNewsMagnitudeOf(store: NewsMagnitudeStore, input: NewsMagnitudeQuery): NewsMagnitude | undefined {
  const itemId = input.itemId?.trim() ?? ''
  if (itemId.length === 0) return undefined
  const record = store.getNewestSentiment(itemId)
  const grade = record?.impactGrade
  if (grade === undefined) return undefined
  if (grade.magnitude === undefined && grade.systemic === undefined && grade.sensitivity === undefined) return undefined
  return grade
}
