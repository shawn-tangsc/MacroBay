import type { IntelligenceAgentCapability } from './capabilityTypes'
import {
  newsSentimentInputSchema,
  newsSentimentOutputSchema,
  newsSentimentItemInputSchema,
  newsSentimentItemOutputSchema
} from './readCapabilitySchemas'
import { newsMaterialCapability } from './newsMaterialCapability'

/**
 * 新闻三条读能力（2026-12-13 从能力目录抽出来）：重点舆情 / 条目详情 / 判读素材。
 *
 * 抽出的理由只有一条：能力目录已顶在体积基线上，只能变小；这三条同域、读的是同一批新闻。
 * 顺序不动（目录里原本就是 舆情 → 条目 → 素材）。
 */
const READ_OUTPUT_BYTES = 64 * 1024

export const newsQueryCapabilities = [
  {
    id: 'query_news_sentiment',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '重点舆情', 'en-US': 'Key news sentiment' },
    description:
      '读取面板「重点舆情」同一份数据：按时间窗口聚合的新闻/公告条目、多空判定、强度、置信度、来源与情绪汇总。限制：这是读时聚合，不触发打分或翻译；窗口内没有条目时 state=empty 并带 news-empty-window，不要当成「没有新闻」；条目正文常只有标题（caveat body-limited），引用时必须带来源与发布时间；不返回原始网页、请求头或凭据。',
    inputSchema: newsSentimentInputSchema,
    outputSchema: newsSentimentOutputSchema,
    handlerId: 'market-intelligence.query-news-sentiment',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_news_sentiment_item',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '舆情条目详情', 'en-US': 'News sentiment item' },
    description:
      '读取单条舆情的详情。返回字段：`state`、`itemId`（原样带回请求里那个），以及 `item` 里的标题、来源、发布时间、多空判定与正文摘录（可能来自翻译）。'
      + '取不到时的状态词：只有 `state=available` 与 `state=unavailable` 两种，**没有 reason 码**——'
      + '`unavailable` 同时覆盖「这条查不到」与「这个读口没接线」，两件事在返回里分不出来，所以只能按「读不到」说，'
      + '**不许写成「没有这条新闻」**，也不许自行编造内容。'
      + '无 id 怎么办：`itemId` 必填，且必须来自 `query_news_sentiment` 的返回（工具不按标题代查、不做模糊匹配）；缺它时工具会拒绝或回 `unavailable`。'
      + '限制：正文摘录受长度限制，缺失时说明只有标题。',
    inputSchema: newsSentimentItemInputSchema,
    outputSchema: newsSentimentItemOutputSchema,
    handlerId: 'market-intelligence.get-news-sentiment-item',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  newsMaterialCapability
] as const satisfies readonly IntelligenceAgentCapability[]
