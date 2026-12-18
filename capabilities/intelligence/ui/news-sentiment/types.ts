import type { NewsSentimentSymbol } from '../../schema/newsSentiment'

/**
 * 舆情列表的筛选形状（2026-12-19 从产品 `useNewsSentiment.ts` 上移）。
 *
 * 这里只放**能力包自己就能说清**的类型：方向、来源、作用域、是否含中性。
 * `NewsSentimentText` 不在这里——它派生自产品的文案表（`typeof productText[…]['newsSentiment']`），
 * 原样搬进包就是「能力包引用产品类型」，需要另一套形状（见群的裁定）。
 */
export type NewsSentimentFilters = {
  direction: 'all' | 'bullish' | 'bearish' | 'neutral' | 'mixed'
  sourceId: 'all' | string
  scope: 'market' | NewsSentimentSymbol
  includeNeutral: boolean
}
