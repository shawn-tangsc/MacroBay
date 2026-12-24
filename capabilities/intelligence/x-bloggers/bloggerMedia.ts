import type { BloggerMediaView } from '../contracts/bloggerMediaView'

/**
 * 博主帖媒体（`/media` 响应 → raw payload → 只读视图）的唯一规范化与校验处。
 *
 * - 只保留 `photo|video|gif` 三类；video/gif 只保留封面地址（`thumbnail_url`），**不保留/不落 mp4**。
 * - 只接受白名单 `https://pbs.twimg.com/...` 预览图；非法 URL/形状逐条丢弃，不拖垮整条帖子。
 * - 每条帖子最多保留 4 个媒体（X 单帖媒体上限，也是卡片展示上限）。
 * - 旧 payload（v1，无 `media` 字段）读出为无媒体，向后兼容。
 */
export const BLOGGER_MEDIA_ALLOWED_HOSTS: readonly string[] = Object.freeze(['pbs.twimg.com'])
export const BLOGGER_MEDIA_MAX_ITEMS = 4

function trimString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.round(value)
}

/** 预览图必须落在白名单 HTTPS 图片域；不接受凭据、端口、空路径。 */
export function isAllowedBloggerPreviewUrl(value: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  if (parsed.port !== '') return false
  const host = parsed.hostname.toLowerCase()
  if (!BLOGGER_MEDIA_ALLOWED_HOSTS.includes(host)) return false
  if (parsed.pathname.length <= 1) return false
  return true
}

function rawMediaEntries(media: unknown): readonly unknown[] {
  if (!media || typeof media !== 'object' || Array.isArray(media)) return []
  const record = media as Record<string, unknown>
  if (Array.isArray(record.all)) return record.all
  const combined: unknown[] = []
  for (const key of ['photos', 'videos', 'gifs']) {
    if (Array.isArray(record[key])) combined.push(...(record[key] as unknown[]))
  }
  return combined
}

/**
 * fxtwitter `/media` 的 `media.all` 项 → 规范化媒体。
 * photo 取 `url`；video/gif 取 `thumbnail_url`（忽略 mp4 `url`）。
 */
export function normalizeXBloggerMediaFromApi(media: unknown): readonly BloggerMediaView[] {
  const out: BloggerMediaView[] = []
  const seen = new Set<string>()
  for (const raw of rawMediaEntries(media)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as Record<string, unknown>
    const kind = entry.type
    if (kind !== 'photo' && kind !== 'video' && kind !== 'gif') continue
    const previewUrl = trimString(kind === 'photo' ? entry.url : entry.thumbnail_url)
    if (previewUrl === undefined || !isAllowedBloggerPreviewUrl(previewUrl)) continue
    if (seen.has(previewUrl)) continue
    seen.add(previewUrl)
    const width = positiveInt(entry.width)
    const height = positiveInt(entry.height)
    const altText = trimString(entry.altText) ?? trimString(entry.ext_alt_text)
    out.push({
      kind,
      previewUrl,
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      ...(altText === undefined ? {} : { altText })
    })
    if (out.length >= BLOGGER_MEDIA_MAX_ITEMS) break
  }
  return out
}

/**
 * raw payload 里的 `media` → 读口视图媒体。
 *
 * 读侧再校验一遍：白名单域名、形状、数值范围；坏条目逐条丢弃，全部坏时返回空数组（视图省略该字段）。
 */
export function readBloggerMediaFromPayload(value: unknown): readonly BloggerMediaView[] {
  if (!Array.isArray(value)) return []
  const out: BloggerMediaView[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as Record<string, unknown>
    const kind = entry.kind
    if (kind !== 'photo' && kind !== 'video' && kind !== 'gif') continue
    const previewUrl = trimString(entry.previewUrl)
    if (previewUrl === undefined || !isAllowedBloggerPreviewUrl(previewUrl)) continue
    if (seen.has(previewUrl)) continue
    seen.add(previewUrl)
    const width = positiveInt(entry.width)
    const height = positiveInt(entry.height)
    const altText = trimString(entry.altText)
    out.push({
      kind,
      previewUrl,
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      ...(altText === undefined ? {} : { altText })
    })
    if (out.length >= BLOGGER_MEDIA_MAX_ITEMS) break
  }
  return out
}
