import { extractNewsBody } from '../news-sentiment/newsDocumentExtractor'
import {
  hotTopicSourceHostnameOf,
  type HotTopicProofErrorCode,
  type HotTopicProofEvidenceKind,
  type HotTopicProofRecord
} from '../contracts/hotTopicProof'

/**
 * 新上榜热点「数据证明」执行器（#85 §4）：代码侧调平台 webSearch + 抓取页，不经过模型。
 *
 * 每话题每次尝试最多 1 次 search + 2 次 fetch；只取真实 provider/fetch 返回的 URL/来源/证据；
 * 只做结构校验（http(s) URL 非 topicUrl 本身、title 非空、content 非空且规范化后不等同 title），
 * 不做数字/词表/语义/字数门禁。provider 未接/未就绪不计 attempts；其余每次尝试 attempts 至多 +1。
 */
export const HOT_TOPIC_PROOF_MAX_PER_ROUND = 10
export const HOT_TOPIC_PROOF_MAX_ATTEMPTS = 3
export const HOT_TOPIC_PROOF_RETRY_DELAY_MS = 30 * 60 * 1000
export const HOT_TOPIC_PROOF_TIMEOUT_MS = 15_000
const MAX_FETCH_CANDIDATES = 2

export type HotTopicProofSearchItem = Readonly<{
  url: string
  title: string
  content: string
  publishedAt?: string
}>

export type HotTopicProofSearchResponse = Readonly<{ results?: readonly unknown[] }>

export type HotTopicProofAttemptDeps = Readonly<{
  now: () => string
  searchWeb?: (request: Readonly<{ keywords: string[] }>) => Promise<HotTopicProofSearchResponse>
  isWebSearchProviderReady?: () => Promise<boolean>
  fetchPage?: (url: string, timeoutMs: number) => Promise<Readonly<{ status: number; html: string }>>
  timeoutMs?: number
  /** proven 时由调用方按当前榜/24h/旧已推条件判定是否 eligible。 */
  isEligible?: (record: HotTopicProofRecord) => boolean
}>

function timeoutError(): Error {
  return Object.assign(new Error('timed out'), { name: 'TimeoutError' })
}

function isAbortOrTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'TimeoutError' || error.name === 'AbortError' || /timed?\s*out/iu.test(error.message)
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { reject(timeoutError()) }, timeoutMs)
    promise.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) }
    )
  })
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
}

/** 页面站点名：优先 og:site_name / application-name / twitter:site；没有返回 undefined。 */
export function siteNameFromHtml(html: string): string | undefined {
  const metaRe = /<meta\b[^>]*>/giu
  for (const match of html.matchAll(metaRe)) {
    const tag = match[0]
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/iu.exec(tag)?.[1]?.trim().toLowerCase()
    const content = /content\s*=\s*["']([^"']*)["']/iu.exec(tag)?.[1]
    if (content === undefined || key === undefined) continue
    if (key !== 'og:site_name' && key !== 'application-name' && key !== 'twitter:site') continue
    const decoded = decodeBasicEntities(content).trim()
    if (decoded !== '') return decoded
  }
  return undefined
}

/** 取可抓取候选（http(s)、title 非空、排除 topicUrl 本身；最多 2 条去重 URL，按 provider 顺序）。 */
function fetchCandidatesOf(results: readonly unknown[], topicUrl: string): readonly HotTopicProofSearchItem[] {
  const topic = topicUrl.trim().replace(/\/+$/u, '')
  const seen = new Set<string>()
  const candidates: HotTopicProofSearchItem[] = []
  for (const raw of results) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const url = typeof row.url === 'string' ? row.url.trim() : ''
    const title = typeof row.title === 'string' ? row.title.trim() : ''
    const content = typeof row.content === 'string' ? row.content.trim() : ''
    if (url === '' || title === '') continue
    if (hotTopicSourceHostnameOf(url) === undefined) continue
    if (url.replace(/\/+$/u, '') === topic) continue
    if (seen.has(url)) continue
    seen.add(url)
    const publishedAt = typeof row.publishedAt === 'string' && row.publishedAt.trim() !== '' ? row.publishedAt.trim() : undefined
    candidates.push({ url, title, content, ...(publishedAt === undefined ? {} : { publishedAt }) })
    if (candidates.length >= MAX_FETCH_CANDIDATES) break
  }
  return candidates
}

/** 合格搜索摘要：content 非空且规范化后不完全等同 title。 */
function snippetCandidatesOf(candidates: readonly HotTopicProofSearchItem[]): readonly HotTopicProofSearchItem[] {
  return candidates.filter((candidate) => {
    if (candidate.content === '') return false
    return normalizeWhitespace(candidate.content).toLowerCase() !== normalizeWhitespace(candidate.title).toLowerCase()
  })
}

type ProofPayload = Readonly<{
  sourceUrl: string; sourceName: string; evidence: string; evidenceKind: HotTopicProofEvidenceKind
  sourcePublishedAt?: string; proofFetchedAt: string
}>

function fetchedArticleProofOf(candidate: HotTopicProofSearchItem, html: string, fetchedAt: string): ProofPayload | undefined {
  let extracted
  try {
    extracted = extractNewsBody({ sourceId: 'hot-topic-proof', html })
  } catch {
    return undefined
  }
  if (extracted.state !== 'available' || extracted.text.trim() === '') return undefined
  const sourceName = siteNameFromHtml(html) ?? hotTopicSourceHostnameOf(candidate.url)
  if (sourceName === undefined) return undefined
  return {
    sourceUrl: candidate.url,
    sourceName,
    evidence: extracted.text.trim(),
    evidenceKind: 'fetched-article',
    ...(candidate.publishedAt === undefined ? {} : { sourcePublishedAt: candidate.publishedAt }),
    proofFetchedAt: fetchedAt
  }
}

function snippetProofOf(candidate: HotTopicProofSearchItem, fetchedAt: string): ProofPayload | undefined {
  const sourceName = hotTopicSourceHostnameOf(candidate.url)
  if (sourceName === undefined || candidate.content.trim() === '') return undefined
  return {
    sourceUrl: candidate.url,
    sourceName,
    evidence: normalizeWhitespace(candidate.content),
    evidenceKind: 'search-snippet',
    ...(candidate.publishedAt === undefined ? {} : { sourcePublishedAt: candidate.publishedAt }),
    proofFetchedAt: fetchedAt
  }
}

function baseOfTopic(topic: HotTopicProofRecord): Readonly<Record<string, unknown>> {
  return {
    slug: topic.slug,
    topicTag: topic.topicTag,
    topicUrl: topic.topicUrl,
    rank: topic.rank,
    ...(topic.discussingCount === undefined ? {} : { discussingCount: topic.discussingCount }),
    firstSeenAt: topic.firstSeenAt,
    ...(topic.marketInfo === undefined ? {} : { marketInfo: topic.marketInfo }),
    ...(topic.backfillRunId === undefined ? {} : { backfillRunId: topic.backfillRunId })
  }
}

function nextUnavailable(
  topic: HotTopicProofRecord,
  nowIso: string,
  attempts: number,
  errorCode: HotTopicProofErrorCode,
  extra: Readonly<Record<string, unknown>> = {}
): HotTopicProofRecord {
  if (attempts >= HOT_TOPIC_PROOF_MAX_ATTEMPTS) {
    return {
      ...baseOfTopic(topic) as HotTopicProofRecord,
      state: 'exhausted', attempts,
      ...extra,
      lastErrorCode: errorCode, updatedAt: nowIso
    }
  }
  const nowMs = Date.parse(nowIso)
  const nextAttemptAt = new Date((Number.isFinite(nowMs) ? nowMs : Date.now()) + HOT_TOPIC_PROOF_RETRY_DELAY_MS).toISOString()
  return {
    ...baseOfTopic(topic) as HotTopicProofRecord,
    state: 'unavailable', attempts,
    ...extra,
    lastErrorCode: errorCode, nextAttemptAt, updatedAt: nowIso
  }
}

/**
 * 一次证明尝试（纯 IO 注入）：返回**完整的下一版证明记录**（调用方 upsert）。
 * 顺序：provider 就绪检查 → 1 次 search → 最多 2 次 fetch（优先正文；失败/无正文回退合格摘要）→ 状态/attempts。
 */
export async function attemptHotTopicProof(
  topic: HotTopicProofRecord,
  deps: HotTopicProofAttemptDeps
): Promise<HotTopicProofRecord> {
  const nowIso = deps.now()
  const timeoutMs = deps.timeoutMs ?? HOT_TOPIC_PROOF_TIMEOUT_MS
  if (typeof deps.searchWeb !== 'function' || typeof deps.isWebSearchProviderReady !== 'function') {
    return {
      ...baseOfTopic(topic) as HotTopicProofRecord,
      state: 'unavailable', attempts: topic.attempts,
      ...(topic.lastAttemptAt === undefined ? {} : { lastAttemptAt: topic.lastAttemptAt }),
      lastErrorCode: 'provider-unwired', nextAttemptAt: nowIso, updatedAt: nowIso
    }
  }
  let ready = false
  try {
    ready = await deps.isWebSearchProviderReady() === true
  } catch {
    ready = false
  }
  if (!ready) {
    return {
      ...baseOfTopic(topic) as HotTopicProofRecord,
      state: 'unavailable', attempts: topic.attempts,
      ...(topic.lastAttemptAt === undefined ? {} : { lastAttemptAt: topic.lastAttemptAt }),
      lastErrorCode: 'provider-not-ready', nextAttemptAt: nowIso, updatedAt: nowIso
    }
  }
  const query = topic.topicTag.trim()
  const attempts = topic.attempts + 1
  let searched
  try {
    searched = await withTimeout(Promise.resolve(deps.searchWeb({ keywords: [query] })), timeoutMs)
  } catch (error) {
    const code: HotTopicProofErrorCode = isAbortOrTimeout(error) ? 'search-timeout' : 'search-error'
    return nextUnavailable(topic, nowIso, attempts, code, { lastAttemptAt: nowIso, query })
  }
  const results = Array.isArray(searched?.results) ? searched.results : []
  const candidates = fetchCandidatesOf(results, topic.topicUrl)
  if (candidates.length === 0) {
    return {
      ...baseOfTopic(topic) as HotTopicProofRecord,
      state: 'unproven', attempts, lastAttemptAt: nowIso, lastErrorCode: 'none', query, updatedAt: nowIso
    }
  }
  const snapshots = snippetCandidatesOf(candidates)
  let lastFetchError: HotTopicProofErrorCode | undefined
  for (const candidate of candidates) {
    if (typeof deps.fetchPage !== 'function') {
      lastFetchError = 'fetch-error'
      continue
    }
    try {
      const page = await withTimeout(Promise.resolve(deps.fetchPage(candidate.url, timeoutMs)), timeoutMs)
      if (page.status < 200 || page.status >= 300) {
        lastFetchError = 'fetch-http-error'
        continue
      }
      const proof = fetchedArticleProofOf(candidate, typeof page.html === 'string' ? page.html : '', nowIso)
      if (proof !== undefined) {
        return {
          ...baseOfTopic(topic) as HotTopicProofRecord,
          ...proof,
          state: 'proven', attempts, lastAttemptAt: nowIso, lastErrorCode: 'none', query,
          eligible: deps.isEligible?.(topic) === true, updatedAt: nowIso
        }
      }
    } catch (error) {
      lastFetchError = isAbortOrTimeout(error) ? 'fetch-timeout' : 'fetch-error'
    }
  }
  if (snapshots.length > 0) {
    const proof = snippetProofOf(snapshots[0]!, nowIso)
    if (proof !== undefined) {
      return {
        ...baseOfTopic(topic) as HotTopicProofRecord,
        ...proof,
        state: 'proven', attempts, lastAttemptAt: nowIso, lastErrorCode: 'none', query,
        eligible: deps.isEligible?.(topic) === true, updatedAt: nowIso
      }
    }
  }
  if (lastFetchError !== undefined) {
    return nextUnavailable(topic, nowIso, attempts, lastFetchError, { lastAttemptAt: nowIso, query })
  }
  return {
    ...baseOfTopic(topic) as HotTopicProofRecord,
    state: 'unproven', attempts, lastAttemptAt: nowIso, lastErrorCode: 'none', query, updatedAt: nowIso
  }
}
