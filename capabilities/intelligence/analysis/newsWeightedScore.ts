/**
 * 权重评分的五项清单字段（#84，2026-12-26 起单次结构化输出只保留字段闭集；
 * 旧的「8 行文本题面/解析/重问」已被单次 JSON 契约与 `newsSingleShotOutput` 取代）。
 */
export const WEIGHTED_SCORE_ITEMS = Object.freeze(['s1', 's2', 's3', 's4', 's5'] as const)
export type WeightedScoreItem = (typeof WEIGHTED_SCORE_ITEMS)[number]
