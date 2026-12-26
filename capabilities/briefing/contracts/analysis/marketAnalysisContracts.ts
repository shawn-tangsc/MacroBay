import { MARKET_ANALYSIS_CONTRACT_POLICY, type EventGroupType } from '@capabilities/shared-contracts'
import type { AnalysisDomain, MarketAnalysisQueryState } from '@capabilities/shared-contracts'
import { isMarketAnalysisCanonicalUtc } from '@capabilities/shared-contracts'

/** 公共只读语义已上移 shared-contracts；这里保留转出，旧调用方不改。 */
export { MARKET_ANALYSIS_QUERY_STATES } from '@capabilities/shared-contracts'
export type { AnalysisDomain, MarketAnalysisQueryState }
import type {
  AnalysisConclusion as PlatformAnalysisConclusion,
  AnalysisSummary as PlatformAnalysisSummary,
  EventGroup as PlatformEventGroup,
  Prediction as PlatformPrediction,
  PredictionLedgerEntry as PlatformPredictionLedgerEntry,
  Scenario as PlatformScenario,
  AnalysisInvalidation,
  AnalysisFreshness
} from '@platform/ai/analysis-run/contracts/analysisOutput'
import type { AnalysisKind } from './analysisKinds'
import type { AnalysisDirectionTerm } from './analystSharedWriting'
import type { FearGreedWork } from './marketAnalysisWorkRecord'
import type { NewsInterpretationRecord } from './newsInterpretationContracts'
import type {
  AgentEvidenceRef,
  AgentFact,
  EvidenceSnapshot,
  SnapshotFactChange,
  SnapshotTrigger,
  SourceHealthFlag
} from './marketAnalysisEvidenceContracts'

/** Re-exported so the original path keeps working; the shapes live in their own file. */
export type {
  AgentFact,
  AgentEvidenceRef,
  SourceHealthFlag,
  SnapshotFactChange,
  SnapshotChange,
  SnapshotTrigger,
  EvidenceSnapshot,
} from './marketAnalysisEvidenceContracts'

/** Re-exported so the original path keeps working; the run shape lives in their own file. */
export type {
  AnalysisPhase,
  AnalysisRetryResult,
  AnalysisRun,
  AnalysisRunStatus,
  AnalysisValidationMode,
} from './marketAnalysisRunContracts'

/** 通用输出契约：形状在平台，能力侧旧路径继续转出。 */
export type {
  AnalysisInvalidation,
  AnalysisComparability,
  AnalysisConclusionDirection,
  AnalysisDirectionConfidence,
  AnalysisDirectionHorizon,
  AnalysisFreshness,
  AnalysisPredictionStatus,
  AnalysisProseLanguage,
  AnalysisScenarioHorizon,
  Catalyst,
  DirectionAdvice,
  EvidenceClaim,
  FactClaim,
  Hypothesis,
  PredictionLedgerCondition,
  PredictionVerification,
  ReactionClaim,
  StoredInvalidation,
  TimelineEntry,
} from '@platform/ai/analysis-run/contracts/analysisOutput'
export type { PredictionErrorClass } from '@platform/ai/analysis-run/contracts/analysisOutput'
export {
  codeFillablePredictionErrorClasses,
  invalidationText,
  PREDICTION_LEDGER_SHAPE_POLICY,
  predictionErrorClasses,
} from '@platform/ai/analysis-run/contracts/analysisOutput'

export { MARKET_ANALYSIS_CONTRACT_POLICY }

export const MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION = 2

export { MARKET_ANALYSIS_CONTEXT_CAVEATS } from './marketAnalysisCaveats'

export const MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID = 'policy-path-market'

export { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '@capabilities/macro-research/browser'

export const MARKET_ANALYSIS_POLICY_PATH_CAVEATS = Object.freeze({
  oddsAreMarketPricing: 'odds-are-market-pricing',
  projectionsFromLatestSepMeeting: 'projections-from-latest-sep-meeting'
} as const)

import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '@capabilities/event-watch/browser'
export { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS }

export const MARKET_ANALYSIS_ID_PREFIXES = Object.freeze({
  eventGroup: 'mi-eg-',
  evidenceSnapshot: 'mi-es-',
  analysisRun: 'mi-ar-',
  summary: 'mi-as-',
  prediction: 'mi-pr-',
  predictionVerification: 'mi-pv-',
  timelineEntry: 'mi-tl-'
})

export type MarketAnalysisDataAccessProfileId = typeof MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId
export type MarketAnalysisIdKind = keyof typeof MARKET_ANALYSIS_ID_PREFIXES

export const MARKET_ANALYSIS_ERROR_CODES = Object.freeze({
  notEnabled: 'analysis-not-enabled',
  profileNotFound: 'analysis-profile-not-found',
  eventGroupNotFound: 'analysis-event-group-not-found',
  snapshotNotFound: 'analysis-snapshot-not-found',
  asOfInvalid: 'analysis-as-of-invalid',
  contextMaxFactsInvalid: 'analysis-context-max-facts-invalid',
  contextTooLarge: 'analysis-context-too-large',
  contextDomainNotAllowed: 'analysis-context-domain-not-allowed',
  idempotencyConflict: 'analysis-idempotency-conflict',
  cooldownActive: 'analysis-cooldown-active',
  reviewLimitReached: 'analysis-review-limit-reached',
  budgetExhausted: 'analysis-budget-exhausted',
  concurrencyBusy: 'analysis-concurrency-busy',
  authorNotRegistered: 'analysis-author-not-registered',
  providerNotReady: 'analysis-provider-not-ready',
  providerError: 'analysis-provider-error',
  timeout: 'analysis-timeout',
  /** 五问里某一问模型什么都没回（空回答）：与「格式不对」「超时」分开说。 */
  emptyAnswer: 'analysis-empty-answer',
  /** 事件已过时效：不判读、不推手机，只留痕。 */
  eventStale: 'analysis-event-stale',
  cancelled: 'analysis-cancelled', newsScoreBelowThreshold: 'analysis-news-score-below-threshold',
  /** 第一问缺标题与条目 id：预检失败，不调用模型（2026-12-20 真库两条空标题 correction）。 */
  newsInputMissing: 'analysis-news-input-missing',
  invalidJson: 'analysis-invalid-json',
  invalidOutputSchema: 'analysis-invalid-output-schema',
  missingEvidence: 'analysis-missing-evidence',
  unsafeOutput: 'analysis-unsafe-output',
  storageFailed: 'analysis-storage-failed',
  archiveUnavailable: 'analysis-archive-unavailable',
  predictionUnsupportedCondition: 'analysis-prediction-unsupported-condition',
  insufficientData: 'analysis-insufficient-data',
  notAvailable: 'analysis-not-available',
  /** 运行没跑完就没了：进程停了、调用没回来、作业掉了。 */
  runInterrupted: 'analysis-run-interrupted',
  triggerLedgerUnreadable: 'analysis-trigger-ledger-unreadable',
  newsIdentityMissing: 'analysis-news-identity-missing',
  newsEvidenceMissing: 'analysis-news-evidence-missing'
})

export const MARKET_ANALYSIS_DOMAIN_ADMISSIONS = Object.freeze([
  'production-ready',
  'connected-but-not-agent-tool',
  'fixture-only',
  'planned',
  'blocked',
  'temporarily-paused'
] as const)

export const MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT = Object.freeze({
  sourceId: 'realmarketapi-market', symbol: 'USTEC', marketType: 'index' as const,
  session: 'us-cash-session', limitation: 'us-cash-session'
} as const)

export const MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT = Object.freeze({
  sourceId: 'binance-futures-positioning', symbol: 'QQQUSDT', baseAsset: 'QQQ', quoteAsset: 'USDT',
  contractType: 'TRADIFI_PERPETUAL', marketType: 'tokenized-proxy' as const,
  session: 'continuous', limitation: 'tokenized-index-proxy'
} as const)

export const MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENTS = Object.freeze([
  MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT, MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT
] as const)

export type MarketAnalysisCrossAssetInstrument = typeof MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENTS[number]

export type MarketAnalysisErrorCode = (typeof MARKET_ANALYSIS_ERROR_CODES)[keyof typeof MARKET_ANALYSIS_ERROR_CODES]

export type MarketAnalysisDomainAdmission = typeof MARKET_ANALYSIS_DOMAIN_ADMISSIONS[number]

export type EventGroupStatus = 'open' | 'monitoring' | 'closed' | 'superseded'
export type { EventGroupType } from '@capabilities/shared-contracts'

export type MarketAnalysisDomainAccess = Readonly<{
  domain: AnalysisDomain
  sourceIds: readonly string[]
  admission: MarketAnalysisDomainAdmission
  queryState: MarketAnalysisQueryState
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
  agentToolAvailable: boolean
  autoTriggerAllowed: boolean
  asOf: string
  freshness: AnalysisFreshness
  factCount: number
  evidenceCount: number
  caveats: readonly string[]
}>

/**
 * 分析来源访问矩阵的一行（§4.1.19 ①）：每个源一条，记录它喂给哪些域、进不进 Agent 工具与自动触发、
 * 通过哪条公共查询 / IPC 方法可读。纯形状，归分析契约（briefing）；各能力只贡献属于自己域的行使。
 */
export type MarketAnalysisSourceAccess = Readonly<{
  sourceId: string
  admission: MarketAnalysisDomainAdmission
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
  agentToolAvailable: boolean
  autoTriggerAllowed: boolean
  caveats: readonly string[]
  /** The context domains this source feeds. One registry entry per source, not one per domain. */
  domains: readonly AnalysisDomain[]
}>

export type MarketAnalysisContextInput = Readonly<{
  eventGroupId: string
  asOf: string
  domains?: readonly AnalysisDomain[]
  maxFacts?: number
}>

export type MarketAnalysisContextAvailable = Readonly<{
  state: 'available'
  schemaVersion: typeof MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION
  profileId: typeof MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId
  eventGroupId: string
  asOf: string
  dataCutoff: string
  snapshotId: string | null
  snapshotHash: string | null
  facts: readonly AgentFact[]
  missingDomains: readonly AnalysisDomain[]
  caveats: readonly string[]
  evidenceRefs: readonly AgentEvidenceRef[]
  sourceHealth: readonly SourceHealthFlag[]
  domainAccess: readonly MarketAnalysisDomainAccess[]
}>

export type MarketAnalysisContextResult =
  | MarketAnalysisContextAvailable
  | Readonly<{ state: 'unavailable'; errorCode: Extract<MarketAnalysisErrorCode, 'analysis-as-of-invalid' | 'analysis-context-max-facts-invalid' | 'analysis-context-domain-not-allowed' | 'analysis-context-too-large'> }>

/** 一条新闻对一个标的的市场含义：印证还是否证，用哪两个读数、什么情况下不成立。 */
export type AnalysisNewsImpactEffect = 'supports' | 'contradicts'

export type AnalysisNewsImpact =
  | Readonly<{
    verdict: 'evaluated'
    checks: readonly Readonly<{ factId: string; effect: AnalysisNewsImpactEffect }>[]
    contradiction: boolean
    invalidation: AnalysisInvalidation
  }>
  | Readonly<{
    verdict: 'no-transmission'
    checkedFactIds: readonly string[]
    reason: string
  }>
  | Readonly<{
    verdict: 'cannot-determine'
    missing: Readonly<{ item: 'amount' | 'symbol' | 'time' | 'market-data'; state: 'not-yet' | 'source-empty' | 'unreadable' }>
  }>

export type AnalysisConclusion = PlatformAnalysisConclusion<{ newsImpact?: AnalysisNewsImpact }>

type MarketAnalysisSummaryExtras = Readonly<{
  newsInterpretation?: NewsInterpretationRecord
  /** 定时盘口的两段动作（避免／建议）；别的档没有。 */
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  /** 资金面卡上那句「一句话故事」；只来自模型输出。 */
  fundsStory?: string
  /**
   * 读者面正文：旧档四段（previous/judgement/expectation/plan），
   * 单段档只写 `report`（如戌狗）。可缺省、可按档位声明只落其中几段。
   */
  sessionNarrative?: Readonly<{
    previous?: string
    judgement?: string
    expectation?: string
    plan?: string
    report?: string
    direction?: AnalysisDirectionTerm
    confidence?: '高' | '中' | '低'
    kind?: 'session-open' | 'calendar-event' | 'ust-rates' | 'market-state' | 'fear-greed' | 'positioning' | 'capital'
    quiet?: boolean
    trigger?: Readonly<{
      ruleId: string
      dataDay?: string
      readings: readonly Readonly<{ key: string; value: number }>[]
      revision?: Readonly<{ key: string; previous: number; current: number }>
      retry?: boolean
    }>
  }>
  /** 子鼠八步逐问答案。 */
  sessionTrace?: readonly Readonly<{ questionId: string; text: string }>[]
  /** 寅虎（恐惧贪婪）一次工作的结构化记录。 */
  fearGreedWork?: FearGreedWork
  /** 辰龙（宏观发布解读）一次工作的结构化记录。 */
  dragonWork?: import('./marketAnalysisDragonWork').DragonWork
  /** §9.45：内部分析观点卡（存在=决定送观点池）；旧记录没有照读。 */
  postCard?: Readonly<{ text: string }>
}>

export type AnalysisSummary = PlatformAnalysisSummary<
  AnalysisKind,
  MarketAnalysisSummaryExtras,
  'BTC' | 'ETH',
  { newsImpact?: AnalysisNewsImpact }
>

export type Scenario = PlatformScenario<'BTC' | 'ETH'>
export type Prediction = PlatformPrediction<'BTC' | 'ETH'>
export type PredictionLedgerEntry = PlatformPredictionLedgerEntry<'BTC' | 'ETH'>
export type EventGroup = PlatformEventGroup<EventGroupType>

/* 规范 UTC 时刻守卫的定义已移到 `@capabilities/shared-contracts`（2026-12-22）；这里保留转出入口，旧调用方不必改。 */
export { isMarketAnalysisCanonicalUtc }

/** 合法有限数。`-0` 算：它在 JSON 里就是 `0`；`NaN`/`±Infinity` 仍拒。 */
export function isMarketAnalysisFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function isMarketAnalysisId(kind: MarketAnalysisIdKind, value: unknown): value is string {
  return typeof value === 'string' && value.length > MARKET_ANALYSIS_ID_PREFIXES[kind].length && value.startsWith(MARKET_ANALYSIS_ID_PREFIXES[kind])
}

export function formatMarketAnalysisDataAccessAcceptanceMarker(details: Readonly<{
  domains: number
  runtimeStatusCasesCovered: number
  agentToolsRegistered: number
  agentToolMismatch: number
}>): string {
  return JSON.stringify({
    marker: 'MI_ANALYSIS_ACCEPTANCE',
    package: 'MI-A03A',
    event: 'data-access-matrix',
    status: 'pass',
    details: {
      domains: details.domains,
      runtimeStatusCasesCovered: details.runtimeStatusCasesCovered,
      agentToolsRegistered: details.agentToolsRegistered,
      agentToolMismatch: details.agentToolMismatch
    }
  })
}
