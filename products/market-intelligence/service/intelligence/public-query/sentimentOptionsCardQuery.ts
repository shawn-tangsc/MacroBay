import { querySentimentOptionsCard as querySentimentOptionsCardInPackage } from '@capabilities/sentiment'

import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'

/**
 * 搬迁转发壳：情绪期权卡复合查询已迁入
 * `capabilities/sentiment/public-query/sentimentOptionsCardQuery.ts`。
 *
 * 源目录仍归产品：这里把 `deribit-options` 的 readiness 注入包内查询，产品调用方一行不改。
 */
export function querySentimentOptionsCard(input: Parameters<typeof querySentimentOptionsCardInPackage>[0]) {
  return querySentimentOptionsCardInPackage({
    ...input,
    readSkewReadiness: input.readSkewReadiness ?? (() => getIntelligenceSourceDefinition('deribit-options')?.readiness)
  })
}

export type {
  OptionSkewCardStoreRead,
  OptionSkewStoredPoint,
  SentimentOptionsCardQueryDependencies
} from '@capabilities/sentiment'
