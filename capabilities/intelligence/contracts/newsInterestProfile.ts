/**
 * 关注画像的纯契约（r57 P1-3，2026-12-25）：
 * 设置面（渲染层）与存储/判读侧共用同一份类型与限值，避免两边各写一套数字。
 *
 * 口径（产品 PRD §2.2）：一行一个方向、自由文本；最多 500 字符 / 20 个方向，按行拆/trim/去空行/
 * 去重；关注门槛 1–10 整数默认 5；清空方向即关闭（`enabled` 由 topics 是否非空派生）。
 */

export const newsInterestProfilePolicy = Object.freeze({
  fileName: 'intelligence-interest-profile.json',
  schemaVersion: 1,
  maxTopics: 20,
  maxChars: 500,
  minThreshold: 1,
  maxThreshold: 10,
  defaultThreshold: 5
})

export type NewsInterestProfile = Readonly<{
  topics: readonly string[]
  threshold: number
  enabled: boolean
  updatedAt: string
}>

/** 设置面写入口的形状：`topics` 是输入框原文（一行一个方向），`threshold` 省略时沿用已存值。 */
export type NewsInterestProfileSaveInput = Readonly<{
  topics: string
  threshold?: number
}>

/** 读取失败的闭集原因（文件不存在 = missing，不算失败）。 */
export type NewsInterestProfileReadFailureReason =
  | 'unreadable'
  | 'invalid-json'
  | 'invalid-shape'
  | 'unsupported-schema'

/**
 * 关注画像读取三态：ok / missing（文件不存在 = 空画像、功能关）/ error（存在但读/解析/校验失败）。
 * **「确实没有」与「读不到」严格分开**：error 不得静默降级成空画像。
 */
export type NewsInterestProfileReadResult =
  | Readonly<{ state: 'ok'; profile: NewsInterestProfile }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'error'; reason: NewsInterestProfileReadFailureReason; detail?: string }>

export const EMPTY_NEWS_INTEREST_PROFILE: NewsInterestProfile = Object.freeze({
  topics: Object.freeze([]),
  threshold: newsInterestProfilePolicy.defaultThreshold,
  enabled: false,
  updatedAt: ''
})

function topicLinesOf(rawLines: readonly string[]): readonly string[] {
  const topics: string[] = []
  for (const line of rawLines) {
    const topic = line.trim().replace(/\s+/gu, ' ')
    if (topic.length === 0) continue
    if (topics.includes(topic)) continue
    topics.push(topic)
  }
  return Object.freeze(topics)
}

/**
 * 输入框原文 → 去空行/trim/去重后的方向列表（**不截断**）。
 * 设置面用它数方向个数与判断「超过 20 个」；截断会让超限输入看起来正好 20 个、误放保存。
 */
export function interestTopicLinesOf(text: string): readonly string[] {
  return topicLinesOf(text.split(/\r?\n/u))
}

/** 一行一个方向：按行拆、trim、去空、去重（保序），最多 20 条、合计最多 500 字符。 */
export function normalizeInterestTopics(input: string | readonly string[]): readonly string[] {
  const lines = topicLinesOf(typeof input === 'string' ? input.split(/\r?\n/u) : [...input])
  const topics: string[] = []
  let totalChars = 0
  for (const topic of lines) {
    if (topics.length >= newsInterestProfilePolicy.maxTopics) break
    if (totalChars + topic.length > newsInterestProfilePolicy.maxChars) break
    topics.push(topic)
    totalChars += topic.length
  }
  return Object.freeze(topics)
}

/** 关注门槛：只认 1–10 整数；不在范围/非整数按默认 5（产品默认），不写越界值。 */
export function normalizeInterestThreshold(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value)
    && value >= newsInterestProfilePolicy.minThreshold && value <= newsInterestProfilePolicy.maxThreshold) {
    return value
  }
  return newsInterestProfilePolicy.defaultThreshold
}

/** 功能是否启用：只有 `enabled` 且 topics 非空才算（清空即关闭）。 */
export function isNewsInterestProfileActive(profile: NewsInterestProfile | undefined): profile is NewsInterestProfile {
  return profile !== undefined && profile.enabled === true && profile.topics.length > 0
}
