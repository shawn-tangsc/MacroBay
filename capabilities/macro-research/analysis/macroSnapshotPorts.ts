import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'
import type { EventGroup, MarketAnalysisContextAvailable } from '@capabilities/briefing/browser'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { MacroMarketSnapshot } from '@capabilities/market-watch'
import type { FundingDomainQueryService } from '@capabilities/derivatives'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { SentimentLegService } from '@capabilities/sentiment'
import type { MarketCalendarPage } from '@capabilities/event-watch/browser'
import type { MacroReleaseQuery, MacroReleaseReadResult } from '@capabilities/event-watch/browser'
import type { MonkeyHandoffReadPage } from '@capabilities/intelligence/browser'
import type { EquityQuoteResult } from '@capabilities/market-watch'
import type {
  AnalysisNewsSentimentQuery,
  EvidenceExcerptQuery,
  IntelligenceItem,
  MarketIntelligenceQueryResult,
  NewsSentimentRecord,
  PersistedNewsItemReader,
  SourceHealthData
} from '@capabilities/intelligence'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'

/**
 * macro-research `buildSnapshot` 的读口运行时（§4.1.14 裁定 C）。
 *
 * 能力经本包与已声明 dependsOn 的公开入口取数；数据库/查询服务与证据读口由产品/平台装配
 * 在启动时经 `configureMacroResearchRuntime(ports)` 注入一次。未配置抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。
 */
export type MacroResearchReadPorts = Readonly<{
  /** 本能力：日历（event-watch 读口的查询函数，由装配注入）。 */
  queryMarketCalendarMonth?: (input: unknown) => MarketCalendarPage
  /** 本能力：宏观市场（美元/黄金）与 FRED 日频利率快照（同步读口，与产品公共查询服务同名方法）。 */
  queryMacroMarketSnapshot?: () => MacroMarketSnapshot | undefined
  queryMacroRatesSnapshot?: () => MacroRatesSnapshot | undefined
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<PolicyPathContextRead>
  /** 事件交易三档：丑牛发布级读口（分支模板 / 发布事实）与申猴交接读口（突发事件）。 */
  queryMacroReleases?: (input: MacroReleaseQuery) => Promise<MacroReleaseReadResult>
  queryMonkeyHandoffEvents?: (input?: Readonly<{ limit?: number; asOf?: string }>) => Promise<MonkeyHandoffReadPage>
  /** 事件交易价位档位：美股报价现值（start-price）。 */
  queryUsEquityQuote?: (symbol: string) => Promise<EquityQuoteResult | undefined>
  /** dependsOn 能力读口：market-watch / derivatives / funds-ledger / sentiment / event-watch。 */
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  queryCapitalConditionsSnapshot: (
    input: Readonly<{ asOf: string }>
  ) => Promise<CapitalConditionsSnapshotResult>
  sentiment: SentimentLegService
  funding: FundingDomainQueryService
  getSourceHealth?: (
    input: Readonly<{ asOf: string }>
  ) => Promise<MarketIntelligenceQueryResult<SourceHealthData>>
  /** 冻结阶段：事件组/运行/快照读口 + 证据摘录读口 + 条目清单（触发项/事件证据/窗口舆情）。 */
  repository: Readonly<{
    getEventGroup: (eventGroupId: string) => Pick<EventGroup, 'eventRefs' | 'groupType'> | undefined
    listRuns: () => readonly Pick<AnalysisRun, 'status' | 'startedAt' | 'queuedAt' | 'completedAt'>[]
    listSnapshots: (eventGroupId: string) => readonly Readonly<{ asOf: string }>[]
  }>
  evidence: EvidenceExcerptQuery
  queryNewsSentiment?: AnalysisNewsSentimentQuery
  listItems: () => readonly IntelligenceItem[]
  readItem?: PersistedNewsItemReader
  listRevisions: () => readonly Readonly<{ itemId: string; detectedAt: string }>[]
  latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  webEvidence?: Readonly<{ lookup: WebEvidenceLookup; now: () => string; timeoutMs?: number }>
  logDiagnostic?: (line: string) => void
}>

export type MacroResearchRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: MacroResearchReadPorts
}>

export type MacroResearchContext = MarketAnalysisContextAvailable
