import type { IntelligenceAgentCapability } from './capabilityTypes'
import {
  capitalConditionsInputSchema,
  capitalConditionsOutputSchema,
  fearGreedSnapshotInputSchema,
  fearGreedSnapshotOutputSchema,
  fundingRateHistoryInputSchema,
  fundingRateHistoryOutputSchema,
  marketDivergenceInputSchema,
  marketDivergenceOutputSchema,
  openInterestHistoryInputSchema,
  openInterestHistoryOutputSchema,
  sentimentOptionsCardInputSchema,
  sentimentOptionsCardOutputSchema
} from './dashboardFactCapabilitySchemas'

const READ_OUTPUT_BYTES = 64 * 1024

/**
 * 六个「面板上看得见的事实」能力（2026-12-04 从 `internal-view` 放出）。
 *
 * 为什么单独一支：`capabilityCatalog.ts` 已经逼近 500 行体积上限，把这六条塞进去把文件顶破了。
 * 这不是第二份目录——它和目录里其它条目同一个类型、同一个数组：
 * `intelligenceAgentCapabilities` 直接用 `...dashboardFactCapabilities` 展开，
 * 所以「一个能力一个 handler」的编译期对账（`Record<CapabilityId, HandlerFactory>`）照样成立。
 */
export const dashboardFactCapabilities = [
  {
    id: 'get_capital_conditions_snapshot',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '资金面读数', 'en-US': 'Capital conditions snapshot' },
    description:
      '读资金面卡片那一刻的读数（稳定币、ETF、杠杆等）。返回字段：`state`（四态原样：available / stale / unavailable / source-disabled）、`asOf`、`failureCode`（读不到时的原因码；available 时缺席），其余字段是该刻各档读数。读不到时给原因码，不返回空数组。',
    inputSchema: capitalConditionsInputSchema,
    outputSchema: capitalConditionsOutputSchema,
    handlerId: 'market-intelligence.get-capital-conditions-snapshot',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  // 「数与看板同源」**未验证**（2026-12-05 判，Chief 认可）：
  // 它的读路径是 `queryFearGreedSnapshot → readFearGreedDailyPoints → pipeline.listMetricEvents()`，
  // 而 pipeline 的 items 是**进程内内存表**；产品库里没有独立的第二个读数可只读复核。
  // 所以这一条今天拿不到「工具 vs 看板」两条并排的对照。**不是「无法验证」，是没取到第二个读数。**
  // 将来补验的方法：用户打开界面上恐惧贪婪那张卡，把那一刻的分数与时刻念出来，与工具输出并排比。
  // 不要为了让这条「有对照」而去补一条独立读取通道——那是为了过检改设计。
  {
    id: 'get_fear_greed_snapshot',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '恐惧贪婪读数', 'en-US': 'Fear and greed snapshot' },
    description:
      '读恐惧贪婪指数那一刻的读数与更新时刻。返回字段：`state`（四态原样：available / stale / unavailable / source-disabled）、`asOf`、`failureCode`（读不到时的原因码），其余是分数与更新时刻；stale 表示拿到的是过期读数，不是 0。',
    inputSchema: fearGreedSnapshotInputSchema,
    outputSchema: fearGreedSnapshotOutputSchema,
    handlerId: 'market-intelligence.get-fear-greed-snapshot',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_funding_rate_history',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '资金费率历史', 'en-US': 'Funding rate history' },
    description:
      '读永续资金费率历史与最新一点。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是时间序列与最新一点。没有数据时说清是「源未给出」还是「拿不到」，不返回空序列。',
    inputSchema: fundingRateHistoryInputSchema,
    outputSchema: fundingRateHistoryOutputSchema,
    handlerId: 'market-intelligence.get-funding-rate-history',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_open_interest_history',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '未平仓量历史', 'en-US': 'Open interest history' },
    description:
      '读永续未平仓量历史（窗口必需）。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是时间序列与各时点读数。读不到给原因，不返回空序列。',
    inputSchema: openInterestHistoryInputSchema,
    outputSchema: openInterestHistoryOutputSchema,
    handlerId: 'market-intelligence.get-open-interest-history',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_market_divergence',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '市场背离', 'en-US': 'Market divergence' },
    description:
      '读市场背离那一刻的判定与两条腿的读数。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是判定与两条腿各自的读数。某条腿读不到时保留它自己的状态，不与「背离不存在」混为一谈。',
    inputSchema: marketDivergenceInputSchema,
    outputSchema: marketDivergenceOutputSchema,
    handlerId: 'market-intelligence.get-market-divergence',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_sentiment_options_card',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情绪与期权合并卡', 'en-US': 'Sentiment and options card' },
    description:
      '读情绪与期权合并卡的两半。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），外加两半各自的状态——某半读不到时保留它自己的状态；期权那一半在存储未接时是「未接入」，不是「没有数据」。',
    inputSchema: sentimentOptionsCardInputSchema,
    outputSchema: sentimentOptionsCardOutputSchema,
    handlerId: 'market-intelligence.get-sentiment-options-card',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  }
] as const satisfies readonly IntelligenceAgentCapability[]
