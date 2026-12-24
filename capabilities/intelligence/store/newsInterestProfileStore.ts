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

import {
  EMPTY_NEWS_INTEREST_PROFILE,
  isNewsInterestProfileActive,
  newsInterestProfilePolicy,
  normalizeInterestThreshold,
  normalizeInterestTopics,
  type NewsInterestProfile
} from '../contracts/newsInterestProfile'

export {
  EMPTY_NEWS_INTEREST_PROFILE,
  isNewsInterestProfileActive,
  newsInterestProfilePolicy,
  normalizeInterestThreshold,
  normalizeInterestTopics
}
export type { NewsInterestProfile }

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
