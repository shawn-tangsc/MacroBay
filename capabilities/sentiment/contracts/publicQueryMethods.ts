/**
 * sentiment 情绪读口的公开查询方法 id（纯常量）。
 *
 * 产品 `contracts/intelligencePublicQueryMethods.ts` 保留总表并按引用展开这两条；方法名只在这里写一次。
 */
export const SENTIMENT_PUBLIC_QUERY_METHODS = {
  queryFearGreedSnapshot: 'intelligence.queryFearGreedSnapshot',
  querySentimentOptionsCard: 'intelligence.querySentimentOptionsCard'
} as const

export type SentimentPublicQueryMethod =
  (typeof SENTIMENT_PUBLIC_QUERY_METHODS)[keyof typeof SENTIMENT_PUBLIC_QUERY_METHODS]
