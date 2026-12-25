import type { RawIntelligenceRecord, RawRecordStore } from '@capabilities/data-sources'

import type { BloggerMediaView } from '../contracts/bloggerMediaView'
import type { BloggerPostMetrics } from '../contracts/bloggerPosts'
import { contentSigOfText } from '../contracts/bloggerValueVerdict'
import { NEWS_SENTIMENT_LIMITS } from '../schema/newsSentiment'
import { trimString, xStatusIdFromUrl } from '../x-articles/xArticlesText'
import { readBloggerMediaFromPayload } from './bloggerMedia'
import { readBloggerMetrics } from './bloggerMetrics'

/**
 * x-bloggers raw record → 博主帖（页面 feed、巳蛇读口、价值闸门共用同一份解析）。
 *
 * 只解析原始记录里的 payload（`kind='x-blogger-post'`）；正文按 `NEWS_SENTIMENT_LIMITS.bodyChars`
 * 截断（与原 feed 读口一致）。读不到正文的帖 `textState='unreadable'`（不是「没有文字」）；
 * 缺 id/url/发布时间/handle 或时刻非法 → 返回 undefined（这条不参与任何读口）。
 */
export type BloggerRawPost = Readonly<{
  rawRecordId: string
  id: string
  handle: string
  displayName?: string
  postedAt: string
  url: string
  text: string
  textState: 'available' | 'unreadable'
  /** 完整正文（截断前）折叠空白后的 sha256：价值判定与读口共用同一份签名。 */
  contentSig: string
  truncated?: boolean
  media?: readonly BloggerMediaView[]
  metrics?: BloggerPostMetrics
}>

type RawPayloadRead = ReturnType<RawRecordStore['readPayloadBody']>

function readMeta(raw: string | undefined): Readonly<{ handle?: string; displayName?: string; truncated?: boolean }> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const handle = trimString(parsed.handle)
    const displayName = trimString(parsed.displayName)
    return {
      ...(handle ? { handle } : {}),
      ...(displayName ? { displayName } : {}),
      ...(parsed.truncated === true ? { truncated: true } : {})
    }
  } catch {
    return {}
  }
}

function handleFromUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') return undefined
    return parsed.pathname.split('/').filter(Boolean)[0]
  } catch {
    return undefined
  }
}

export function bloggerRawPostOf(
  record: RawIntelligenceRecord,
  readPayloadBody: (record: RawIntelligenceRecord) => RawPayloadRead
): BloggerRawPost | undefined {
  const meta = readMeta(record.payloadMetaJson)
  const read = readPayloadBody(record)
  let payload: Record<string, unknown> | undefined
  if (read.state === 'inline' || read.state === 'file') {
    try {
      const parsed = JSON.parse(read.body) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        && (parsed as Record<string, unknown>).kind === 'x-blogger-post') {
        payload = parsed as Record<string, unknown>
      }
    } catch {
      payload = undefined
    }
  }
  const id = trimString(payload?.id) ?? record.externalId ?? xStatusIdFromUrl(record.sourceUrl ?? '')
  const url = trimString(payload?.url) ?? record.sourceUrl
  const postedAtRaw = trimString(payload?.postedAt) ?? record.publishedAt
  const handle = trimString(payload?.handle) ?? meta.handle ?? handleFromUrl(url)
  if (!id || !url || !postedAtRaw || !handle) return undefined
  const postedMs = Date.parse(postedAtRaw)
  if (!Number.isFinite(postedMs)) return undefined
  const rawText = typeof payload?.text === 'string' && payload.text.trim().length > 0 ? payload.text : undefined
  const textState: 'available' | 'unreadable' = rawText === undefined ? 'unreadable' : 'available'
  const contentSig = contentSigOfText(rawText ?? '')
  let text = rawText ?? ''
  let truncated = payload?.truncated === true || meta.truncated === true
  if (text.length > NEWS_SENTIMENT_LIMITS.bodyChars) {
    text = text.slice(0, NEWS_SENTIMENT_LIMITS.bodyChars)
    truncated = true
  }
  const displayName = trimString(payload?.displayName) ?? meta.displayName
  const media = readBloggerMediaFromPayload(payload?.media)
  const metrics = readBloggerMetrics(payload?.metrics)
  return {
    rawRecordId: record.rawRecordId,
    id,
    handle,
    ...(displayName ? { displayName } : {}),
    postedAt: new Date(postedMs).toISOString(),
    url,
    text,
    textState,
    contentSig,
    ...(truncated ? { truncated: true } : {}),
    ...(media.length > 0 ? { media } : {}),
    ...(metrics === undefined ? {} : { metrics })
  }
}
