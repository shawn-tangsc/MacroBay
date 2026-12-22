import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 新闻舆情数据系列的中文词（不含市场/日历/资金等其它能力的词）。 */
export const intelligenceAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'news-sentiment': '新闻舆情',
    'event-excerpt': '事件摘要'
  }),
  caveat: Object.freeze({
    'news-sentiment-unavailable': '新闻舆情不可用',
    'news-sentiment-none-in-window': '这段时间没有新的强舆情（库读得到）'
  })
}) satisfies MarketAnalysisVocabularyFragment
