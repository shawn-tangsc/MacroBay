import { hashPayload } from '@platform/jobs'

import type { AppendRawRecordInput } from '@capabilities/data-sources'
import { NEWS_ENRICH_BODY_BUDGET } from '../schema/newsBodyBudget'
import type { IntelligenceSourceConfig } from '@capabilities/data-sources'

/**
 * BlockBeats 律动中文快讯解析（r59）。纯函数；不读网络、不读环境变量、不打印密钥。
 * 响应形状按技术方案：`{ status: 0, data: [...] }`；非 0/非数组/坏 JSON/超上限 → 整轮失败；
 * 单条缺标题或时间 → 丢该条；全部条目都解析不出 → 具名失败（不当成空轮）。
 */
export const BLOCKBEATS_NEWSFLASH_PARSER_VERSION = 'blockbeats-newsflash-v1'
export const BLOCKBEATS_NEWSFLASH_SOURCE_ID = 'blockbeats-newsflash'
export const BLOCKBEATS_DEFAULT_ENDPOINT = 'https://api-pro.theblockbeats.info/v1/newsflash'
export const BLOCKBEATS_DEFAULT_MAX_AGE_DAYS = 0.25
export const BLOCKBEATS_DEFAULT_PAGE_SIZE = 50
export const BLOCKBEATS_DEFAULT_MAX_RESPONSE_CHARS = 1_000_000

export type BlockbeatsNewsflashItem = Readonly<{
  id?: string
  externalId: string
  sourceDedupeKey: string
  title: string
  summary?: string
  bodyText: string
  publishedAt: string
  publishedAtRaw: string
  sourceUrl?: string
  pic?: string
  blockbeatsType?: string | number
}>

export type BlockbeatsNewsflashParseResult = Readonly<{
  items: readonly BlockbeatsNewsflashItem[]
  total: number
  dropped: number
}>

function fail(code: string): never {
  throw new Error(code)
}

export function buildBlockbeatsNewsflashUrl(
  input: Readonly<{ endpointUrl?: unknown; pageSize?: unknown; language?: unknown }> = {},
  options: Readonly<{ size?: number; page?: number; language?: string }> = {}
): string {
  const endpoint = typeof input.endpointUrl === 'string' && input.endpointUrl.trim().length > 0
    ? input.endpointUrl.trim()
    : BLOCKBEATS_DEFAULT_ENDPOINT
  const configuredSize = Number(options.size ?? input.pageSize ?? BLOCKBEATS_DEFAULT_PAGE_SIZE)
  const size = Number.isFinite(configuredSize)
    ? Math.min(50, Math.max(1, Math.trunc(configuredSize)))
    : BLOCKBEATS_DEFAULT_PAGE_SIZE
  const language = options.language ?? (typeof input.language === 'string' && input.language.trim().length > 0 ? input.language.trim() : 'cn')
  const url = new URL(endpoint)
  url.searchParams.set('page', String(options.page ?? 1))
  url.searchParams.set('size', String(size))
  url.searchParams.set('lang', language)
  return url.toString()
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

export function decodeBlockbeatsEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
}

/** HTML → 纯文本：先整段去 script/style（大小写不敏感、跨行），再剥标签、解码基本实体、压缩空白。 */
export function cleanBlockbeatsHtml(input: unknown): string {
  if (typeof input !== 'string') return ''
  const withoutBlocks = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  const withBreaks = withoutBlocks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
  const plain = decodeBlockbeatsEntities(withBreaks.replace(/<[^>]*>/g, ' '))
  return plain
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

function cleanTitle(input: unknown): string {
  return cleanBlockbeatsHtml(input).replace(/\s+/g, ' ').trim()
}

function validHttpUrl(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined
  const raw = input.trim()
  if (raw.length === 0) return undefined
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined
  } catch {
    return undefined
  }
}

/** 规范化链接（去 fragment、去 utm_* 参数、host 小写、去末尾斜杠）→ 稳定摘要。 */
export function normalizeBlockbeatsUrl(input: string): string {
  const parsed = new URL(input.trim())
  parsed.hash = ''
  const keys = [...parsed.searchParams.keys()]
  for (const key of keys) {
    if (key.toLowerCase().startsWith('utm_')) parsed.searchParams.delete(key)
  }
  parsed.hostname = parsed.hostname.toLowerCase()
  const path = parsed.pathname.replace(/\/+$/u, '') || '/'
  parsed.pathname = path
  return parsed.toString()
}

function blockbeatsDedupeKeyOf(input: Readonly<{ id?: string; sourceUrl?: string; title: string; publishedAtRaw: string }>): {
  externalId: string
  sourceDedupeKey: string
} {
  if (input.id !== undefined && input.id.trim().length > 0) {
    const id = input.id.trim()
    return { externalId: id, sourceDedupeKey: `${BLOCKBEATS_NEWSFLASH_SOURCE_ID}:${id}` }
  }
  if (input.sourceUrl !== undefined) {
    let canonicalUrl: string
    try {
      canonicalUrl = normalizeBlockbeatsUrl(input.sourceUrl)
    } catch {
      canonicalUrl = input.sourceUrl
    }
    const hash = hashPayload(canonicalUrl)
    return { externalId: `url:${hash}`, sourceDedupeKey: `${BLOCKBEATS_NEWSFLASH_SOURCE_ID}:url:${hash}` }
  }
  const hash = hashPayload(`${input.title.replace(/\s+/g, ' ').trim().toLowerCase()}|${input.publishedAtRaw}`)
  return { externalId: `title:${hash}`, sourceDedupeKey: `${BLOCKBEATS_NEWSFLASH_SOURCE_ID}:title:${hash}` }
}

function componentsMatch(date: Date, year: number, month: number, day: number, hour: number, minute: number, second: number): boolean {
  return date.getUTCFullYear() === year
    && date.getUTCMonth() + 1 === month
    && date.getUTCDate() === day
    && date.getUTCHours() === hour
    && date.getUTCMinutes() === minute
    && date.getUTCSeconds() === second
}

/**
 * 解析北京时间（UTC+8，无夏令时）到 UTC ISO。
 * 支持 `YYYY-MM-DD HH:mm:ss` / `YYYY-MM-DDTHH:mm:ss`（无时区 → +08:00）与带 Z/±hh:mm 的 ISO。
 * 非法日期/时间（如 2 月 30 日）返回 undefined。
 */
export function parseBlockbeatsCreateTimeUtc(raw: unknown): { iso: string; raw: string } | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(trimmed)
  if (local !== null) {
    const [, y, m, d, h, mi, s, ms] = local
    const msValue = ms === undefined ? 0 : Number(ms.padEnd(3, '0'))
    const localAsUtc = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(mi), Number(s), msValue)
    if (!Number.isFinite(localAsUtc)) return undefined
    // 校验原始本地日期分量没有滚动（避免 2 月 30 日被 Date 归一成 3 月）。
    const check = new Date(localAsUtc)
    if (!componentsMatch(check, Number(y), Number(m), Number(d), Number(h), Number(mi), Number(s))) return undefined
    const utcMs = localAsUtc - 8 * 60 * 60 * 1000
    return { iso: new Date(utcMs).toISOString(), raw: trimmed }
  }
  const zoned = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:?\d{2})$/i.exec(trimmed)
  if (zoned !== null) {
    const offset = zoned[8]!.toUpperCase()
    const normalizedOffset = offset === 'Z' || /^[+-]\d{2}:\d{2}$/.test(offset)
      ? offset
      : `${offset.slice(0, 3)}:${offset.slice(3)}`
    const ms = Date.parse(trimmed.replace(zoned[8]!, normalizedOffset))
    return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), raw: trimmed } : undefined
  }
  return undefined
}

function readList(data: unknown): readonly unknown[] | undefined {
  if (Array.isArray(data)) return data
  if (data !== null && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['list', 'items', 'newsflash', 'data']) {
      if (Array.isArray(record[key])) return record[key] as readonly unknown[]
    }
  }
  return undefined
}

function itemOf(raw: unknown): BlockbeatsNewsflashItem | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const title = cleanTitle(record.title)
  if (title.length === 0) return undefined
  const rawTime = record.create_time ?? record.createTime
  const time = parseBlockbeatsCreateTimeUtc(rawTime)
  if (time === undefined) return undefined
  const rawId = record.id ?? record.newsflash_id
  const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : undefined
  const link = validHttpUrl(record.link)
  const url = validHttpUrl(record.url)
  const sourceUrl = link ?? url
  const pic = validHttpUrl(record.pic)
  const content = cleanBlockbeatsHtml(record.content).slice(0, NEWS_ENRICH_BODY_BUDGET)
  const summary = content.length > 0 ? content : undefined
  const bodyText = [title, summary].filter((part): part is string => part !== undefined).join('\n\n')
  const rawType = record.type
  const blockbeatsType = typeof rawType === 'string' || typeof rawType === 'number' ? rawType : undefined
  const key = blockbeatsDedupeKeyOf({
    ...(id === undefined || id.length === 0 ? {} : { id }),
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    title,
    publishedAtRaw: time.raw
  })
  return {
    ...(id === undefined || id.length === 0 ? {} : { id }),
    ...key,
    title,
    ...(summary === undefined ? {} : { summary }),
    bodyText,
    publishedAt: time.iso,
    publishedAtRaw: time.raw,
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    ...(pic === undefined ? {} : { pic }),
    ...(blockbeatsType === undefined ? {} : { blockbeatsType })
  }
}

export function parseBlockbeatsNewsflashResponse(
  body: string,
  options: Readonly<{ now: Date; maxAgeDays?: number; maxResponseChars?: number }>
): BlockbeatsNewsflashParseResult {
  const maxResponseChars = options.maxResponseChars ?? BLOCKBEATS_DEFAULT_MAX_RESPONSE_CHARS
  if (typeof body !== 'string' || body.length > maxResponseChars) fail('blockbeats-response-too-large')
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    fail('blockbeats-api-invalid-response')
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) fail('blockbeats-api-invalid-response')
  const record = payload as Record<string, unknown>
  if (record.status !== 0) fail('blockbeats-api-invalid-response')
  const rawItems = readList(record.data)
  if (rawItems === undefined) fail('blockbeats-api-invalid-response')
  if (rawItems.length === 0) return { items: [], total: 0, dropped: 0 }
  const parsed: BlockbeatsNewsflashItem[] = []
  let dropped = 0
  for (const raw of rawItems) {
    const item = itemOf(raw)
    if (item === undefined) {
      dropped += 1
      continue
    }
    parsed.push(item)
  }
  if (parsed.length === 0) fail('blockbeats-all-items-invalid')
  const maxAgeDays = options.maxAgeDays ?? BLOCKBEATS_DEFAULT_MAX_AGE_DAYS
  const windowMs = Math.max(0, maxAgeDays) * 24 * 60 * 60 * 1000
  const cutoff = options.now.getTime() - windowMs
  const inWindow = parsed.filter((item) => Date.parse(item.publishedAt) >= cutoff)
  return { items: inWindow, total: rawItems.length, dropped }
}

/** 原始记录 payload 里的条目 JSON → ParsedIntelligenceRecord（供 adapter.parseRawRecord 用）。 */
export function parseBlockbeatsNewsflashPayload(body: string): {
  externalId: string
  sourceDedupeKey: string
  title: string
  summary?: string
  bodyText: string
  publishedAt: string
  publishedAtRaw: string
  sourceUrl?: string
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    fail('blockbeats-payload-invalid')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) fail('blockbeats-payload-invalid')
  const record = parsed as Record<string, unknown>
  const title = typeof record.title === 'string' ? record.title : ''
  const externalId = typeof record.externalId === 'string' ? record.externalId : ''
  const publishedAt = typeof record.publishedAt === 'string' ? record.publishedAt : ''
  if (title.trim().length === 0 || externalId.length === 0 || !Number.isFinite(Date.parse(publishedAt))) {
    fail('blockbeats-payload-invalid')
  }
  return {
    externalId,
    sourceDedupeKey: typeof record.sourceDedupeKey === 'string' ? record.sourceDedupeKey : `${BLOCKBEATS_NEWSFLASH_SOURCE_ID}:${externalId}`,
    title,
    ...(typeof record.summary === 'string' && record.summary.length > 0 ? { summary: record.summary } : {}),
    bodyText: typeof record.bodyText === 'string' ? record.bodyText : title,
    publishedAt,
    publishedAtRaw: typeof record.publishedAtRaw === 'string' ? record.publishedAtRaw : publishedAt,
    ...(typeof record.sourceUrl === 'string' ? { sourceUrl: record.sourceUrl } : {})
  }
}

export function blockbeatsNewsflashToRawRecords(input: {
  config: IntelligenceSourceConfig
  runId: string
  items: readonly BlockbeatsNewsflashItem[]
}): AppendRawRecordInput[] {
  return input.items.map((item) => {
    const payloadBody = JSON.stringify(item)
    return {
      sourceId: input.config.sourceId,
      runId: input.runId,
      externalId: item.externalId,
      ...(item.sourceUrl === undefined ? {} : { sourceUrl: item.sourceUrl }),
      publishedAt: item.publishedAt,
      publishedAtRaw: item.publishedAtRaw,
      payloadFormat: 'json' as const,
      payloadRefType: 'inline' as const,
      payloadBody,
      payloadHash: hashPayload(payloadBody),
      sourceDedupeKey: item.sourceDedupeKey,
      parserVersion: BLOCKBEATS_NEWSFLASH_PARSER_VERSION
    }
  })
}
