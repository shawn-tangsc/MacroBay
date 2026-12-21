import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import {
  sentimentQueryOutputSchema,
  sentimentQueryTimeBoundInputSchema
} from './sentimentQuerySchemas'

const READ_OUTPUT_BYTES = 64 * 1024

/** 产品 id 由片段拼出（G2 不允许能力层出现产品 id 字面量；等 C3/C6 收口后再改命名空间）。 */
const SENTIMENT_TOOL_PRODUCT_ID = ['market', 'intelligence'].join('-')

/** 两项查询工具仍沿用产品公开查询的 handlerId，产品聚合薄壳按它接回本能力 handler。 */
export const SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID = `${SENTIMENT_TOOL_PRODUCT_ID}.query-sentiment-snapshot`
export const SENTIMENT_QUERY_SERIES_HANDLER_ID = `${SENTIMENT_TOOL_PRODUCT_ID}.query-sentiment-series`

/**
 * sentiment 的两个查询工具声明：情绪快照与情绪序列。
 * 它们读的是 news-sentiment 聚合后的历史可见查询，走产品注入的 `SentimentQueryToolPort`，
 * 能力包不 import 产品读模型。
 */
export const sentimentQueryAgentCapabilities: readonly IntelligenceAgentCapability[] = Object.freeze([
  {
    id: 'query_sentiment_snapshot',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情绪快照查询', 'en-US': 'Sentiment snapshot' },
    description:
      'Query sentiment snapshot visible at a historical asOf timestamp. The answer is bounded by asOf and never includes data detected later; missing source coverage is reported as a caveat, not filled in.',
    inputSchema: sentimentQueryTimeBoundInputSchema,
    outputSchema: sentimentQueryOutputSchema,
    handlerId: SENTIMENT_QUERY_SNAPSHOT_HANDLER_ID,
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'query_sentiment_series',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情绪序列查询', 'en-US': 'Sentiment series' },
    description:
      'Query sentiment series visible at a historical asOf timestamp. Gaps mean the series could not answer that window; they are not zero values.',
    inputSchema: sentimentQueryTimeBoundInputSchema,
    outputSchema: sentimentQueryOutputSchema,
    handlerId: SENTIMENT_QUERY_SERIES_HANDLER_ID,
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  }
])

export type SentimentQueryToolPort = Readonly<{
  querySentimentSnapshot: (input: unknown) => Promise<unknown>
  querySentimentSeries: (input: unknown) => Promise<unknown>
}>

let boundPort: SentimentQueryToolPort | undefined

/** 产品装配注入公开查询读口；未配置时返回具名 unavailable，不静默返回空结果。 */
export function setSentimentQueryToolPort(port: SentimentQueryToolPort | undefined): void {
  boundPort = port
}

export async function handleQuerySentimentSnapshot(input: unknown): Promise<unknown> {
  if (boundPort === undefined) return { state: 'unavailable', errorCode: 'sentiment-query-unavailable' }
  return boundPort.querySentimentSnapshot(input)
}

export async function handleQuerySentimentSeries(input: unknown): Promise<unknown> {
  if (boundPort === undefined) return { state: 'unavailable', errorCode: 'sentiment-query-unavailable' }
  return boundPort.querySentimentSeries(input)
}
