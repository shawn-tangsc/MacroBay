import type { NewsDocumentRecord, NewsSentimentRecord } from '../schema/newsSentiment'
import {
  NEWS_SENTIMENT_LIMITS,
  NEWS_SENTIMENT_MODEL_FAILURE_CODES,
  NEWS_SENTIMENT_SCORED_LANGUAGES,
  isNewsPolarity,
  isNewsSymbol
} from '../schema/newsSentiment'

/**
 * 写库前的形状校验：**坏数据不许变成事实**。
 *
 * 从 `newsSentimentStore.ts` 拆出来的理由不是行数（那个文件贴着 500 行门禁），是职责：
 * 存储那一份负责建表与写入，这里只回答「这一条记不记」。
 */

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function assertDocument(document: NewsDocumentRecord): void {
  if (!document.itemId.trim() || !document.sourceId.trim()) throw new Error('invalid-news-document')
  if (document.state !== 'failed' && !document.url.trim()) throw new Error('invalid-news-document')
  assertIso(document.fetchedAt)
  if (!Number.isSafeInteger(document.bodyChars) || document.bodyChars < 0) throw new Error('invalid-news-document')
  if (!['available', 'too-short', 'failed'].includes(document.state)) throw new Error('invalid-news-document')
}

export function assertSentiment(record: NewsSentimentRecord): void {
  if (!record.itemId.trim() || !record.sourceId.trim()) throw new Error('invalid-news-sentiment')
  assertIso(record.publishedAt)
  assertIso(record.scoredAt)
  if (!isNewsPolarity(record.polarity)) throw new Error('invalid-news-sentiment')
  // strength 2026-12-13 起停写：可以缺席；有值时仍必须是 1–5 的整数（旧行照旧校验）。
  if (record.strength !== undefined && (!Number.isInteger(record.strength) || record.strength < 1 || record.strength > 5)) {
    throw new Error('invalid-news-sentiment')
  }
  // 置信可以问不到（2026-12-08）：缺席/null 是「不可得」，与 0 分（很不确定）不是一件事。
  if (record.confidence != null && (!Number.isInteger(record.confidence) || record.confidence < 0 || record.confidence > 100)) {
    throw new Error('invalid-news-sentiment')
  }
  // 状态字段必须是固定枚举（用户 2026-11-11）：`failed:<码>` 的码也在闭集里，不许自由文本。
  if (record.scoredLanguage !== undefined && !(NEWS_SENTIMENT_SCORED_LANGUAGES as readonly string[]).includes(record.scoredLanguage)) {
    throw new Error('invalid-news-sentiment')
  }
  if (record.reasonState !== undefined && !isReasonState(record.reasonState)) throw new Error('invalid-news-sentiment')
  if (record.titleTranslationState !== undefined && !isTitleTranslationState(record.titleTranslationState)) {
    throw new Error('invalid-news-sentiment')
  }
  // 事实段的结局与理由同一套闭集（done / failed:<码>）：状态字段不许自由文本。
  if (record.factState !== undefined && !isReasonState(record.factState)) throw new Error('invalid-news-sentiment')
  if (record.reasonText !== undefined && (record.reasonText.trim().length === 0 || record.reasonText.length > NEWS_SENTIMENT_LIMITS.reasonTextChars)) {
    throw new Error('invalid-news-sentiment')
  }
  if (record.symbols.some((symbol) => !isNewsSymbol(symbol))) throw new Error('invalid-news-sentiment')
  if (record.engine !== 'model' && record.engine !== 'rules') throw new Error('invalid-news-sentiment')
  for (const entity of record.entities ?? []) {
    if (!entity.name.trim()) throw new Error('invalid-news-sentiment')
    if (!['person', 'org', 'bill', 'asset', 'event'].includes(entity.kind)) throw new Error('invalid-news-sentiment')
  }
  // 键的形状由 `storyKeyOf` 独占；写进来的东西不符合这个形状，就是有人绕过了合成函数。
  if (record.storyKey !== undefined && !/^story:\d{4}-\d{2}-\d{2}:.+$/.test(record.storyKey)) {
    throw new Error('invalid-news-sentiment')
  }
  if (record.why !== undefined && (record.why.trim().length === 0 || record.why.length > NEWS_SENTIMENT_LIMITS.whyChars)) {
    throw new Error('invalid-news-sentiment')
  }
}

function isReasonState(value: string): boolean {
  if (value === 'done') return true
  return value.startsWith('failed:') && (NEWS_SENTIMENT_MODEL_FAILURE_CODES as readonly string[]).includes(value.slice('failed:'.length))
}

function isTitleTranslationState(value: string): boolean {
  if (value === 'done' || value === 'not-needed') return true
  if (!value.startsWith('failed:')) return false
  const code = value.slice('failed:'.length)
  return code === 'title-too-long' || (NEWS_SENTIMENT_MODEL_FAILURE_CODES as readonly string[]).includes(code)
}

export function assertIso(value: string): void {
  if (!ISO_RE.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('invalid-timestamp')
  }
}
