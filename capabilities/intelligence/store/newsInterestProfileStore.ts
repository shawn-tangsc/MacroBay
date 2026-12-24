/**
 * 关注画像存储（r57 P1-3，2026-12-25；产品 PRD `62b5648` §②）。
 *
 * 独立 JSON 文件（`capabilities/intelligence/store` 名下），schemaVersion 1；字段：
 * `{ topics: string[], threshold: number, enabled: boolean, updatedAt }`。
 * 产品口径：一行一个方向、自由文本；最多 500 字符 / 20 个方向，按行拆/trim/去重；关注门槛 1–10
 * 默认 5；清空即关闭（不单独设开关，`enabled` 由 topics 是否非空派生）。
 * 默认空 = 功能关；无画像时第一问题面/解析/字段/行为与现状字节一致。
 *
 * **读取三态（2026-12-25 阻断修复）**：文件不存在 = 空画像（`missing`）；存在但读取/解析/权限/
 * 形状/版本失败 = `error`（`unreadable / invalid-json / invalid-shape / unsupported-schema`）。
 * `read()` 保留旧签名：`missing` 返回空画像；`error` 抛 `NewsInterestProfileReadError`（不静默吞错）。
 * 保存前先读一次：文件已存在但读不出来时拒绝覆盖（先报错），不把坏文件当空画像重新写掉。
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  EMPTY_NEWS_INTEREST_PROFILE,
  isNewsInterestProfileActive,
  newsInterestProfilePolicy,
  normalizeInterestThreshold,
  normalizeInterestTopics,
  type NewsInterestProfile,
  type NewsInterestProfileReadFailureReason,
  type NewsInterestProfileReadResult
} from '../contracts/newsInterestProfile'

export {
  EMPTY_NEWS_INTEREST_PROFILE,
  isNewsInterestProfileActive,
  newsInterestProfilePolicy,
  normalizeInterestThreshold,
  normalizeInterestTopics
}
export type { NewsInterestProfile, NewsInterestProfileReadFailureReason, NewsInterestProfileReadResult }

export class NewsInterestProfileReadError extends Error {
  readonly reason: NewsInterestProfileReadFailureReason
  constructor(reason: NewsInterestProfileReadFailureReason, detail?: string) {
    super(detail === undefined
      ? `news-interest-profile-read-failed:${reason}`
      : `news-interest-profile-read-failed:${reason}:${detail}`)
    this.name = 'NewsInterestProfileReadError'
    this.reason = reason
  }
}

/**
 * 判读/推送/摘要共用的安全读：读取失败不得静默当空画像——记内部日志（带 source 与失败原因），
 * 本次按「未启用相关度过滤」照常继续（不丢新闻、不筛）。
 */
export function readInterestProfileForPipeline(
  read: (() => NewsInterestProfile) | undefined,
  source: string
): NewsInterestProfile | undefined {
  if (read === undefined) return undefined
  try {
    return read()
  } catch (error) {
    console.log(JSON.stringify({
      marker: 'MI_NEWS_INTEREST_PROFILE_READ_FAILED',
      source,
      reason: error instanceof Error ? error.message : String(error)
    }))
    return undefined
  }
}

type ParsedProfile =
  | Readonly<{ ok: true; profile: NewsInterestProfile }>
  | Readonly<{ ok: false; reason: 'invalid-shape' | 'unsupported-schema' }>

function parseStored(raw: unknown): ParsedProfile {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid-shape' }
  const record = raw as Record<string, unknown>
  if (record.schemaVersion === undefined || typeof record.schemaVersion !== 'number' || !Number.isInteger(record.schemaVersion)) {
    return { ok: false, reason: 'invalid-shape' }
  }
  if (record.schemaVersion !== newsInterestProfilePolicy.schemaVersion) return { ok: false, reason: 'unsupported-schema' }
  if (!Array.isArray(record.topics) || record.topics.some((entry) => typeof entry !== 'string')) {
    return { ok: false, reason: 'invalid-shape' }
  }
  if (typeof record.threshold !== 'number' || normalizeInterestThreshold(record.threshold) !== record.threshold) {
    return { ok: false, reason: 'invalid-shape' }
  }
  if (typeof record.updatedAt !== 'string') return { ok: false, reason: 'invalid-shape' }
  const topics = normalizeInterestTopics(record.topics as readonly string[])
  return {
    ok: true,
    profile: Object.freeze({
      topics,
      threshold: record.threshold,
      enabled: topics.length > 0,
      updatedAt: record.updatedAt
    })
  }
}

export type NewsInterestProfileStore = Readonly<{
  /** 三态读取：missing 与 error 严格分开。 */
  readResult: () => NewsInterestProfileReadResult
  /** 旧签名兼容：missing → 空画像；error → 抛 `NewsInterestProfileReadError`（不静默吞错）。 */
  read: () => NewsInterestProfile
  /** 写入前先读：文件已存在但读不出（error）时抛错、不覆盖坏文件。 */
  save: (input: Readonly<{ topics: string | readonly string[]; threshold?: unknown }>) => NewsInterestProfile
}>

export function createNewsInterestProfileStore(
  filePath: string,
  options: Readonly<{ now?: () => string }> = {}
): NewsInterestProfileStore {
  const clock = options.now ?? (() => new Date().toISOString())
  const readResult = (): NewsInterestProfileReadResult => {
    let raw: string
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code === 'ENOENT') return { state: 'missing' }
      return {
        state: 'error',
        reason: 'unreadable',
        ...(error instanceof Error ? { detail: error.message } : {})
      }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch (error) {
      return {
        state: 'error',
        reason: 'invalid-json',
        ...(error instanceof Error ? { detail: error.message } : {})
      }
    }
    const checked = parseStored(parsed)
    if (!checked.ok) return { state: 'error', reason: checked.reason }
    return { state: 'ok', profile: checked.profile }
  }
  const read = (): NewsInterestProfile => {
    const result = readResult()
    if (result.state === 'ok') return result.profile
    if (result.state === 'missing') return EMPTY_NEWS_INTEREST_PROFILE
    throw new NewsInterestProfileReadError(result.reason, result.detail)
  }
  const save: NewsInterestProfileStore['save'] = (input) => {
    const current = readResult()
    if (current.state === 'error') {
      // 坏文件先报错，不把「读不到」当成「没有」再覆盖掉。
      throw new NewsInterestProfileReadError(current.reason, current.detail)
    }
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
    const checked = parseStored(next)
    if (!checked.ok) throw new NewsInterestProfileReadError(checked.reason)
    return checked.profile
  }
  return Object.freeze({ readResult, read, save })
}
