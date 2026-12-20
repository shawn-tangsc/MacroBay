/** 搬迁转发壳（§4.1.4）：新闻情绪读时聚合已迁 `capabilities/intelligence/news-sentiment/newsSentimentQuery.ts`，经 `@capabilities/intelligence` 转出。 */
export { createNewsSentimentQuery } from '@capabilities/intelligence'
export type {
  NewsSentimentItemDetail,
  NewsSentimentItemView,
  NewsSentimentView
} from '@capabilities/intelligence'
