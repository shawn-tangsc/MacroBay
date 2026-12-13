import type { BriefingNewsItem } from '../../../contracts/dailyBriefing'
import type { NewsSentimentItemView } from '../news-sentiment/newsSentimentQuery'
import { usableTranslatedTitle } from '../news-sentiment/newsTitleLanguage'

/**
 * One scored news item as the briefing stores it.
 *
 * The translated headline is attached only when it was translated into **this edition's** language.
 * A translation into another language (the interface's, usually) must not leak in — that cross-
 * language fallback is exactly how a Chinese headline ended up in an English edition.
 */
export function toBriefingNewsItem(item: NewsSentimentItemView, locale: 'zh-CN' | 'en-US'): BriefingNewsItem {
  // 共用判据（2026-12-07 抽出来）：日报与舆情三面不许各写一份。
  const translated = usableTranslatedTitle(item, locale)
  return Object.freeze({
    itemId: item.itemId,
    title: item.title,
    ...(translated ? { translatedTitle: translated } : {}),
    sourceName: item.sourceName,
    publishedAt: item.publishedAt,
    polarity: item.polarity,
    // strength 停写后新档没有这个字段：有才写，不补 0/3。
    ...(item.strength === undefined ? {} : { strength: item.strength }),
    // 置信可缺席（四问链路不问它）：缺席就整个字段不出，不填 0 冒充「很不确定」。
    ...(item.confidence === undefined ? {} : { confidence: item.confidence }),
    symbols: Object.freeze([...item.symbols])
  })
}
