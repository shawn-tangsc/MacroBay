import { newsSentimentTriggerPolicy } from './newsSentimentTriggerPolicy'

/**
 * 新闻准入闸（r57 P0，2026-12-25）：只准入「发布在 3 小时窗内、非终态/已成功、首次出现」的新条目。
 *
 * 不满足时**不写占位行、不触发、不写 dispatch**，只记 `mi.news.admission-skipped`。
 * 旧 2115 条由 dispatch 一次性迁移标 terminal，这里靠 dispatch 过滤，永不命中。
 */
export const NEWS_SENTIMENT_ADMISSION_WINDOW_MS = newsSentimentTriggerPolicy.freshnessWindowMs

export type NewsSentimentAdmissionSkipReason = 'sentiment-stale' | 'sentiment-invalid-time' | 'duplicate'

export function isWithinAdmissionWindow(input: Readonly<{ publishedAt: string | undefined; now: string }>): boolean {
  if (input.publishedAt === undefined) return false
  const published = Date.parse(input.publishedAt)
  const now = Date.parse(input.now)
  if (!Number.isFinite(published) || !Number.isFinite(now)) return false
  return now - published <= NEWS_SENTIMENT_ADMISSION_WINDOW_MS
}

export function newsSentimentAdmissionGate(input: Readonly<{
  item: Readonly<{ itemId: string; publishedAt?: string }>
  now: string
  /** dispatch 账本读口（按 itemId）；终态/已成功 = 不再准入（重复/旧积压）。 */
  dispatchOf: (itemId: string) => Readonly<{ state: string }> | undefined
}>): Readonly<{ admitted: true }> | Readonly<{ admitted: false; reason: NewsSentimentAdmissionSkipReason }> {
  const dispatch = input.dispatchOf(input.item.itemId)
  if (dispatch !== undefined && (dispatch.state === 'terminal' || dispatch.state === 'succeeded')) {
    return { admitted: false, reason: 'duplicate' }
  }
  const publishedAt = input.item.publishedAt
  if (publishedAt === undefined || !Number.isFinite(Date.parse(publishedAt)) || !Number.isFinite(Date.parse(input.now))) {
    return { admitted: false, reason: 'sentiment-invalid-time' }
  }
  if (Date.parse(input.now) - Date.parse(publishedAt) > NEWS_SENTIMENT_ADMISSION_WINDOW_MS) {
    return { admitted: false, reason: 'sentiment-stale' }
  }
  return { admitted: true }
}
