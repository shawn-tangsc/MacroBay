/**
 * 关注画像存储（r57 P1-3，2026-12-25；产品 PRD `62b5648` §②）。
 *
 * 独立 JSON 文件（`capabilities/intelligence/store` 名下），schemaVersion 1；字段：
 * `{ topics: string[], threshold: number, enabled: boolean, updatedAt }`。
 * 产品口径：一行一个方向、自由文本；最多 500 字符 / 20 个方向，按行拆/trim/去重；关注门槛 1–10
 * 默认 5；清空即关闭（不单独设开关，`enabled` 由 topics 是否非空派生）。
 * 默认空 = 功能关；无画像时第一问题面/解析/字段/行为与现状字节一致。
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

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

export const EMPTY_NEWS_INTEREST_PROFILE: NewsInterestProfile = Object.freeze({
  topics: Object.freeze([]),
  threshold: newsInterestProfilePolicy.defaultThreshold,
  enabled: false,
  updatedAt: ''
})

/** 一行一个方向：按行拆、trim、去空、去重（保序），最多 20 条、合计最多 500 字符。 */
export function normalizeInterestTopics(input: string | readonly string[]): readonly string[] {
  const raw = typeof input === 'string' ? input.split(/\r?\n/u) : [...input]
  const topics: string[] = []
  let totalChars = 0
  for (const line of raw) {
    const topic = line.trim().replace(/\s+/gu, ' ')
    if (topic.length === 0) continue
    if (topics.includes(topic)) continue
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

function parseStored(raw: unknown): NewsInterestProfile {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_NEWS_INTEREST_PROFILE
  const record = raw as Record<string, unknown>
  if (record.schemaVersion !== undefined && record.schemaVersion !== newsInterestProfilePolicy.schemaVersion) {
    return EMPTY_NEWS_INTEREST_PROFILE
  }
  if (record.schemaVersion === undefined) return EMPTY_NEWS_INTEREST_PROFILE
  const topics = normalizeInterestTopics(Array.isArray(record.topics)
    ? record.topics.filter((entry): entry is string => typeof entry === 'string')
    : [])
  const threshold = normalizeInterestThreshold(record.threshold)
  return Object.freeze({
    topics,
    threshold,
    enabled: topics.length > 0,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : ''
  })
}

export type NewsInterestProfileStore = Readonly<{
  read: () => NewsInterestProfile
  save: (input: Readonly<{ topics: string | readonly string[]; threshold?: unknown }>) => NewsInterestProfile
}>

export function createNewsInterestProfileStore(
  filePath: string,
  options: Readonly<{ now?: () => string }> = {}
): NewsInterestProfileStore {
  const clock = options.now ?? (() => new Date().toISOString())
  const read = (): NewsInterestProfile => {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
      return parseStored(parsed)
    } catch {
      return EMPTY_NEWS_INTEREST_PROFILE
    }
  }
  const save: NewsInterestProfileStore['save'] = (input) => {
    const topics = normalizeInterestTopics(input.topics)
    const next: NewsInterestProfile & { schemaVersion: number } = Object.freeze({
      schemaVersion: newsInterestProfilePolicy.schemaVersion,
      topics,
      threshold: normalizeInterestThreshold(input.threshold),
      enabled: topics.length > 0,
      updatedAt: clock()
    })
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`
      writeFileSync(temporary, JSON.stringify(next), 'utf8')
      renameSync(temporary, filePath)
    } catch {
      // 写失败按现状返回（不抛进判读链）；调用方要校验可重读。
    }
    return parseStored(next)
  }
  return Object.freeze({ read, save })
}
