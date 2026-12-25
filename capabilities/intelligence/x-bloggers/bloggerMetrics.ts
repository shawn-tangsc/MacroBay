import type { BloggerPostMetrics } from '../contracts/bloggerPosts'

export const BLOGGER_METRIC_KEYS = [
  'views',
  'replies',
  'reposts',
  'likes',
  'bookmarks',
  'quotes'
] as const

/**
 * 安全读取 X 返回的 6 项计数：只接受非负安全整数，缺/非法字段缺席，不补 0。
 * 全都不合法/缺席返回 undefined，不落空对象。
 */
export function readBloggerMetrics(value: unknown): BloggerPostMetrics | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const metrics: Partial<Record<(typeof BLOGGER_METRIC_KEYS)[number], number>> = {}
  for (const key of BLOGGER_METRIC_KEYS) {
    const candidate = record[key]
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0) {
      metrics[key] = candidate
    }
  }
  return Object.keys(metrics).length > 0 ? metrics : undefined
}
