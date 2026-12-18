/**
 * intelligence 能力（申猴 · 情报黑市）的渲染层入口：只转出渲染层要用的纯符号与类型，
 * 从叶子模块直接取，不经过运行时入口 `index.ts`（那条传递图带 node 存储）。
 */
export { NEWS_SENTIMENT_WINDOWS, NEWS_SENTIMENT_WINDOW_MS } from '../schema/newsSentiment'
export type {
  NewsSentimentQuery,
  NewsSentimentSettings,
  NewsSentimentSettingsView,
  NewsSentimentWindow
} from '../schema/newsSentiment'
export { usableTranslatedTitle } from '../news-sentiment/newsTitleLanguage'
export type { NewsSentimentPatrolView } from '../news-sentiment/newsSentimentPatrolView'
export { newsArrivalTemplates } from '../contracts/newsArrivalSentences'
export {
  newsSentimentStorageReasonOfMessage,
  type NewsSentimentStorageReason
} from '../contracts/newsSentimentStorage'
export { SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS } from '../square-hot-topics/squareHotTopicsPatrol'
export type { NewsSentimentFilters } from './newsSentiment/types'
