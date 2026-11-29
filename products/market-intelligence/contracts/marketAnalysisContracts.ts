import type { AnalysisKind } from './analysisKinds'
import type { NewsInterpretationRecord } from './newsInterpretationContracts'
import type {
  AgentFact,
  AgentEvidenceRef,
  SourceHealthFlag,
  SnapshotFactChange,
  SnapshotChange,
  SnapshotTrigger,
  EvidenceSnapshot,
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

export const MARKET_ANALYSIS_CONTRACT_POLICY = Object.freeze({
  /**
   * 3：快照可以带触发指针 `trigger`（R37）。旧版本照旧有效——字段可选，读取端接受 1–3；
   * 1 是 policy-path 事实还没有 `sourceUrl` 的时代。
   */
  schemaVersion: 3,
  dataAccessProfileId: 'crypto-market-analysis-v1',
  outputSchemaVersion: 3,
  maximumModelFieldCharacters: 2_000,
  maximumModelOutputBytes: 256 * 1024,
  maximumCollectionItems: 160,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const)

/**
 * The shape version of a stored analysis context result.
 *
 * It stays in the contract, unlike the fact budget it used to sit next to, because
 * `MarketAnalysisContextAvailable` names it in its type: bumping it changes every reader's
 * compile, which is exactly what a contract constant does. How many facts a context carries is a
 * runtime budget and lives in `service/intelligence/analysis/analysisContextPolicy.ts`.
 */
export const MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION = 2

export const MARKET_ANALYSIS_CONTEXT_CAVEATS = Object.freeze({
  maxItemsTruncated: 'max-items-truncated',
  sourceHealthUnavailable: 'source-health-unavailable',
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  evidenceUnavailable: 'evidence-unavailable',
  notComparable: 'not-comparable',
  /** The news-sentiment store could not answer, so this run carries no new 舆情 facts. */
  newsSentimentUnavailable: 'news-sentiment-unavailable',
  /** 期权偏斜这一路读不到（指数还在时也要写进缺口：两条腿不许互相顶替）。 */
  optionSkewUnavailable: 'option-skew-unavailable',
  /** 偏斜历史还没攒满分析窗口（r48 AC-15）：结论不得据此声称历史水位 / 长期均值。 */
  optionSkewCoverageShort: 'option-skew-coverage-short',
  macroCalendarUnavailable: 'macro-calendar-unavailable',
  macroCalendarEmpty: 'macro-calendar-empty',
  macroCalendarConsensusUnavailable: 'macro-calendar-consensus-unavailable',
  /** Both values exist but no displayable difference can be computed (unit form or zero denominator). */
  providerSurpriseNotComparable: 'provider-surprise-not-comparable',
  macroCalendarQueryNotWired: 'macro-calendar-query-not-wired',
  /** 这个上下文里有读者自填的数值（汇总一句；逐条来源由 `reader-entered-*` 指标名承担）。 */
  readerEnteredValue: 'reader-entered-value',
  /**
   * The Nasdaq 100 row's preferred instrument is a cash index: it prints only inside the US cash
   * session, so it cannot explain a move that happened while its market was shut.
   */
  crossAssetIndexCashSession: 'us-cash-session',
  /**
   * The same row fell back to Binance's tokenised `QQQUSDT` perpetual: a 24/7 synthetic that is not the
   * standard index, and whose price is its own market rather than the index itself.
   */
  crossAssetIndexProxy: 'tokenized-index-proxy',
  /**
   * A source whose newest reading is older than its own freshness bound answered, but not with a
   * current value: the reading is dropped from the facts and the gap is named instead.
   */
  queryStale: 'query-stale',
  /**
   * Two daily series disagreed about which trading day they describe, so the difference between them
   * describes no single day. The legs are still facts; their spread is not stated.
   */
  macroRatesMixedPeriods: 'macro-rates-mixed-observation-dates',
  /** The policy-path source is enabled but the read has no meeting or no usable odds. */
  policyPathUnavailable: 'policy-path-unavailable',
  /** The policy-path fact set hit its own fixed budget. */
  policyPathTruncated: 'policy-path-facts-truncated',
  /** The odds exist but the series does not reach back 24 hours yet, so no change is stated. */
  policyPathChange24hUnavailable: 'policy-path-24h-change-unavailable',
  /** No SEP is stored for a meeting at or before the analysis boundary. */
  policyPathSepUnavailable: 'policy-path-sep-unavailable',
  /** Neither a parsed statement nor FRED published a target range. */
  policyPathRangeUnavailable: 'policy-path-target-range-unavailable',
  /** A computed source URL was not https on an admitted host, so it was dropped. */
  policyPathSourceUrlInvalid: 'policy-path-source-url-invalid'
} as const)

/** The source whose facts the analysis reads as a *fixed share* of the context, not an open feed. */
export const MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID = 'policy-path-market'

/**
 * The metric names one policy-path fact may carry: the closed set the projection writes and the
 * model vocabulary, validator and prompt read. How many of them a run may take, and how many prompt
 * characters they may cost, are budgets and live in `analysis/analysisRunPolicy.ts`.
 */
export const MARKET_ANALYSIS_POLICY_PATH_METRICS = Object.freeze({
  nextMeetingDate: 'policy-next-meeting-date',
  impliedProbability: 'policy-implied-probability',
  probabilityChange24h: 'policy-implied-probability-change-24h',
  targetRange: 'policy-target-range',
  sepMedianCurrentYear: 'policy-sep-median-current-year',
  sepMedianPath: 'policy-sep-median-path',
  lastDecisionVote: 'policy-last-decision-vote'
} as const)

export const MARKET_ANALYSIS_POLICY_PATH_CAVEATS = Object.freeze({
  oddsAreMarketPricing: 'odds-are-market-pricing',
  projectionsFromLatestSepMeeting: 'projections-from-latest-sep-meeting'
} as const)

/**
 * The metric names one macro-calendar fact may carry. This is the identity set a stored fact and its
 * reader must agree on, so it stays in the contract; how many calendar events a read may page
 * through is a budget and lives in `analysis/analysisRunPolicy.ts`.
 */
export const MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS = Object.freeze({
  eventName: 'event-name', lifecycleState: 'lifecycle-state', scheduledDate: 'scheduled-date',
  scheduledAt: 'scheduled-at', officialReleaseDate: 'official-release-date', actual: 'actual', previous: 'previous',
  // Market expectation. The official route has no consensus source; the 0xRouter route does,
  // and a change in expectation moves a conclusion without any released value changing.
  consensus: 'consensus',
  // Derived: actual − market expectation. The unit of this fact is the presentation unit
  // (`pp` or `relative-percent`), so a conclusion can cite the surprise instead of subtracting
  // two display strings it cannot compare.
  surprise: 'surprise',
  /** 来源即指标名（v2 §5）：读者的数**替代** `actual` / `consensus` / `surprise`，值只出现一次。 */
  readerEnteredActual: 'reader-entered-actual',
  readerEnteredConsensus: 'reader-entered-consensus',
  readerEnteredSurprise: 'reader-entered-surprise'
} as const)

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
  providerNotReady: 'analysis-provider-not-ready',
  providerError: 'analysis-provider-error',
  timeout: 'analysis-timeout',
  cancelled: 'analysis-cancelled',
  invalidJson: 'analysis-invalid-json',
  invalidOutputSchema: 'analysis-invalid-output-schema',
  missingEvidence: 'analysis-missing-evidence',
  unsafeOutput: 'analysis-unsafe-output',
  storageFailed: 'analysis-storage-failed',
  archiveUnavailable: 'analysis-archive-unavailable',
  predictionUnsupportedCondition: 'analysis-prediction-unsupported-condition',
  insufficientData: 'analysis-insufficient-data',
  notAvailable: 'analysis-not-available',
  /** 运行没跑完就没了：进程停了、调用没回来、作业掉了。不是模型也不是数据的错，读者可再试一次。 */
  runInterrupted: 'analysis-run-interrupted'
})

/**
 * MI-A03A owns the admission vocabulary.  Runtime query state is deliberately
 * kept in a separate tuple so a missing/empty value cannot be represented as
 * a numeric zero or as an admission decision.
 */
export const MARKET_ANALYSIS_DOMAIN_ADMISSIONS = Object.freeze([
  'production-ready',
  'connected-but-not-agent-tool',
  'fixture-only',
  'planned',
  'blocked',
  'temporarily-paused'
] as const)

export const MARKET_ANALYSIS_QUERY_STATES = Object.freeze([
  'available',
  'empty',
  'stale',
  'unavailable',
  'missing',
  'not-comparable'
] as const)

/**
 * The two instruments admitted behind the Nasdaq 100 row, in preference order.
 *
 * `USTEC` is the provider's real Nasdaq 100 index and answers the row by default; `QQQUSDT` is
 * Binance's tokenised perpetual and answers it only when the real source has nothing. The analysis
 * facts name whichever one answered them, so a conclusion can never read a proxy price as the index —
 * and each carries its own limitation as a caveat rather than a claim to be rediscovered.
 */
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
export type MarketAnalysisQueryState = typeof MARKET_ANALYSIS_QUERY_STATES[number]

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

export type AnalysisDomain = 'macro' | 'capital' | 'sentiment' | 'funding' | 'cross-asset'
export type EventGroupStatus = 'open' | 'monitoring' | 'closed' | 'superseded'
export type EventGroupType = 'macro' | 'market-reaction' | 'capital' | 'sentiment' | 'funding' | 'cross-asset'
export type AnalysisPhase = 'initial' | 'review' | 'correction'
export type AnalysisRunStatus = 'queued' | 'running' | 'succeeded' | 'invalid-output' | 'failed' | 'cancelled' | 'stale' | 'superseded'
export type AnalysisFreshness = 'fresh' | 'stale' | 'missing' | 'unavailable' | 'closed'
export type AnalysisComparability = 'comparable' | 'proxy' | 'not-comparable'
export type AnalysisScenarioHorizon = '0-15m' | '15m-2h' | '2h-24h' | '1d-3d'

/**
 * The three horizons an operation direction is stated for: the next day, the next week, the next
 * month. The scenarios above describe intraday paths; these say what to do, and for how long.
 */
export type AnalysisDirectionHorizon = 'short' | 'medium' | 'long'
export type AnalysisDirectionConfidence = 'low' | 'medium' | 'high'

/**
 * One horizon's operation direction.
 *
 * `direction` is one of the five terms the conclusion's own marker uses (`analysisDirectionPolicy`),
 * so the panel colours it with the same palette it already uses for the overall verdict.
 */
/** 语言无关的方向 key；界面按当前语言取标签（`productText…conclusionDirection`）。 */
export type AnalysisConclusionDirection = 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'

export type DirectionAdvice = Readonly<{
  horizon: AnalysisDirectionHorizon
  /** New runs write the language-neutral key; summaries published before it hold the old Chinese term. */
  direction: string
  rationale: string
  confidence: AnalysisDirectionConfidence
  evidenceRefIds: readonly string[]
}>
export type AnalysisPredictionStatus = 'pending' | 'confirmed' | 'partially-confirmed' | 'invalidated' | 'expired' | 'insufficient-data'

export type EventGroup = Readonly<{
  id: string
  schemaVersion: 1
  status: EventGroupStatus
  groupType: EventGroupType
  mergeKey: string
  firstObservedAt: string
  lastObservedAt: string
  reviewDeadlineAt: string
  eventRefs: readonly string[]
  triggerCount: number
  reviewCount: number
  currentSummaryId: string | null
  supersededByGroupId: string | null
  revision: number
  createdAt: string
  updatedAt: string
}>


/**
 * Which criterion the trigger-focus rule used on this run (`missing-trigger-focus`).
 *
 * A pass rate that mixes these is not comparable: the degraded form only checks the citation, and
 * a run where the rule never executed has no verdict at all. Passing runs still carry the mode,
 * because the denominator needs to know which standard they were held to.
 */
export type AnalysisValidationMode =
  | 'strict'
  | 'reference-only'
  | 'not-applicable:no-change'
  | 'not-applicable:truncated'
  | 'not-applicable:empty-set'

/**
 * How a claimed transport retry ended. `cancelled` is a real outcome, not a missing one: the claim
 * already spent the day's chance, and leaving the result empty would make the quota look free.
 */
export type AnalysisRetryResult = 'succeeded' | 'failed' | 'cancelled'

export type AnalysisRun = Readonly<{
  id: string
  schemaVersion: 1
  /**
   * 这条运行属于哪条解析线（R39）。写入必填；旧行由存储层读成 `market`，
   * 新写入缺这一项会被 `validateRun` 拒绝——默认值只给历史数据兜底。
   */
  analysisKind: AnalysisKind
  eventGroupId: string
  snapshotId: string
  snapshotHash: string
  analysisPhase: AnalysisPhase
  triggerKey: string
  idempotencyKey: string
  status: AnalysisRunStatus
  attempt: number
  retryOfRunId: string | null
  modelProviderId: string | null
  modelId: string | null
  policyVersion: string
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1 | 2 | 3
  jobRunId: string | null
  traceId: string | null
  failureCode: string | null
  failureDetailCode: string | null
  /** Set at freeze time, before the model runs; null for runs written before this column existed. */
  validationMode: AnalysisValidationMode | null
  /** The run that opened the failure episode this run belongs to; null while it has not failed. */
  notificationEpisodeRunId?: string | null
  /**
   * When this run's one transport retry was **claimed**, in UTC — written before the second call so a
   * crash in between still spends the day's one chance. Absent for runs that never retried, including
   * every run written before the column existed.
   */
  retryUsedAt?: string | null
  /** How the retry ended; filled after it finishes. Absent while unclaimed or still in flight. */
  retryResult?: AnalysisRetryResult | null
  queuedAt: string
  startedAt: string | null
  completedAt: string | null
}>

/**
 * The conclusion of one analysis, as data rather than as prose carrying machine markers.
 *
 * `direction` is a language-neutral key so any reader locale renders its own label; the remaining
 * fields are prose in the language the run was asked to answer in. Keeping the structure here means
 * the validator and every surface read fields, never natural-language tokens.
 */
/** 一条新闻对一个标的的市场含义：印证还是否证，用哪两个读数、什么情况下不成立。 */
export type AnalysisNewsImpactEffect = 'supports' | 'contradicts'

/**
 * 触发型分析的必答块（R37 §3）。只有快照带 `trigger` 时必填。
 *
 * 三支互斥：查得到 → `evaluated`；查过但没有传导 → `no-transmission`；缺关键信息 → `cannot-determine`。
 * 缺口用闭集枚举表达，界面按「缺哪一项 × 三种状态」拼句，校验不读句子。
 */
export type AnalysisNewsImpact =
  | Readonly<{
    verdict: 'evaluated'
    /** 至少两条、都是市场域事实（不是舆情事实），用来印证或否证这条新闻。 */
    checks: readonly Readonly<{ factId: string; effect: AnalysisNewsImpactEffect }>[]
    /** 必须等于「checks 里同时出现 supports 与 contradicts」。 */
    contradiction: boolean
    invalidation: AnalysisInvalidation
  }>
  | Readonly<{
    verdict: 'no-transmission'
    /** 查过哪些事实（≥2），证明是「查过没有传导」而不是懒得写。 */
    checkedFactIds: readonly string[]
    reason: string
  }>
  | Readonly<{
    verdict: 'cannot-determine'
    missing: Readonly<{ item: 'amount' | 'symbol' | 'time' | 'market-data'; state: 'not-yet' | 'source-empty' | 'unreadable' }>
  }>

export type AnalysisConclusion = Readonly<{
  direction: AnalysisConclusionDirection
  /** The one-sentence verdict: mechanism and its effect on the asset. */
  summary: string
  /** What moved since the previous snapshot; states "no change" instead of inventing one. */
  change: string
  /** Cause → intermediate variable → effect → conditions, as one readable chain. */
  causalChain: string
  /** Conditions under which this conclusion holds. */
  conditions: readonly string[]
  /** The macro side, when it carries part of the verdict. */
  macro: string | null
  /** Which side of the evidence is stronger, when that is worth stating. */
  evidenceStrength: string | null
  /** Gaps in the evidence and how each one limits confidence. */
  dataGaps: readonly string[]
  /**
   * 触发型分析的新闻含义（R37）。**只读历史**：R39 之后市场线不再写这个字段，也不再按它拒收；
   * 旧摘要照旧读得出来。新闻线在 C 笔换成 `NewsInterpretation` 契约之前仍可能写它。
   */
  newsImpact?: AnalysisNewsImpact
}>

export type AnalysisSummary = Readonly<{
  id: string
  /** 1 = 没有语言字段；2 = 带 `proseLanguage`；3 = 失效条件换成引用快照的结构。 */
  schemaVersion: 1 | 2 | 3
  /**
   * 这份正文属于哪条解析线（R39）。
   *
   * 类型上可空是因为 R39 之前发布的记录里没有这个字段；**新写入必须带**，
   * `commitSuccessfulAnalysis` 缺它即失败。读侧由存储层按旧行归 `market`。
   */
  analysisKind?: AnalysisKind
  analysisRunId: string
  /**
   * 这份正文是用哪种语言写的（生成时的界面语言）。旧记录没有这个字段：读出来是不认识、
   * 不标注，绝不是「当前语言」或「未知」。
   */
  proseLanguage?: 'zh-CN' | 'en-US'
  eventGroupId: string
  version: number
  /**
   * Legacy free text (`方向：偏空：…本次变化：…`) from summaries published before the structured
   * conclusion existed. Read-only history: new runs write `conclusion` instead.
   */
  eventAssessment?: string
  /** Structured conclusion written by current runs. */
  conclusion?: AnalysisConclusion
  /**
   * 新闻线的结构化记录（R39 C）。
   *
   * 抽屉不读它——界面只渲染 `conclusion` 的三段正文；它随记录整块存，供校验、审计与将来
   * 换渲染。市场分析的摘要没有这个字段。
   */
  newsInterpretation?: NewsInterpretationRecord
  knownFacts: readonly FactClaim[]
  transmissionHypotheses: readonly Hypothesis[]
  marketReaction: readonly ReactionClaim[]
  supportingEvidence: readonly EvidenceClaim[]
  counterEvidence: readonly EvidenceClaim[]
  scenarios: readonly Scenario[]
  /** One entry per horizon, produced by the model and required by the validator. */
  directions: readonly DirectionAdvice[]
  nextCatalysts: readonly Catalyst[]
  dataCaveats: readonly string[]
  evidenceRefs: readonly string[]
  createdAt: string
}>

export type FactClaim = Readonly<{ factId: string; statement: string; evidenceRefIds: readonly string[] }>
export type Hypothesis = Readonly<{ statement: string; evidenceRefIds: readonly string[] }>
export type ReactionClaim = Readonly<{ statement: string; factIds: readonly string[]; evidenceRefIds: readonly string[] }>
export type EvidenceClaim = Readonly<{ statement: string; evidenceRefId: string }>
/**
 * 后续关注：一句话 + 它依据的证据，外加**可选**的日历事件键。
 *
 * `calendarEventKey` 只在它指向日历上某一场时写，而且必须与快照里那条日历事实的 `eventKey`
 * **逐字相等**（服务端会核，对不上整份拒）。有了它，「后续关注」里那句话指向日历上哪一场是可查的，
 * 不再是读者无法核对的一句自由文本；没有指向具体某一场的催化剂不写这个字段，不写不算错。
 */
export type Catalyst = Readonly<{
  statement: string
  evidenceRefIds: readonly string[]
  calendarEventKey?: string
}>
/**
 * 失效条件：**引用快照里已经存在的东西**，不是一句可以随便写价位的自由文本。
 *
 * - `fact`：引用快照里的某条事实（`factId` 是快照里的 id），失效方向只有跌破/涨破两种；
 * - `instant`：快照里的一个时刻（事实的观测时刻或快照的 as-of）。
 *
 * `statement` 只是给读者看的那句话，**校验不读它**——读句子等于用词表猜事实，换一种说法就绕过。
 */
export type AnalysisInvalidation =
  | Readonly<{ kind: 'fact'; factId: string; relation: 'below' | 'above'; statement: string }>
  | Readonly<{ kind: 'instant'; at: string; statement: string }>

/** v1/v2 已存储的摘要里这一栏是字符串：读出来照旧显示，不回写成「未知」。 */
export type StoredInvalidation = AnalysisInvalidation | string

export function invalidationText(invalidation: StoredInvalidation): string {
  return typeof invalidation === 'string' ? invalidation : invalidation.statement
}

export type Scenario = Readonly<{
  asset: 'BTC' | 'ETH'
  horizon: AnalysisScenarioHorizon
  baseCase: string
  conditions: readonly string[]
  /** 新生成的一律是结构（`AnalysisInvalidation`）；字符串只出现在旧记录里，见 `StoredInvalidation`。 */
  invalidation: StoredInvalidation
  status: 'pending'
}>

export type Prediction = Readonly<{
  id: string
  schemaVersion: 1
  summaryId: string
  asset: 'BTC' | 'ETH'
  horizonStart: string
  horizonEnd: string
  baseCase: string
  conditions: readonly string[]
  invalidation: string
  nextCatalyst: string | null
  status: AnalysisPredictionStatus
  verificationDueAt: string
  createdAt: string
}>

export type PredictionVerification = Readonly<{
  id: string
  predictionId: string
  status: AnalysisPredictionStatus
  evaluatedAt: string
  ruleVersion: 'prediction-verification.v1'
  evidenceRefs: readonly string[]
  reasonCode: string
  reason: string
}>

/**
 * The fixed shape of a verdict ledger row.
 *
 * A conclusion is deleted after fourteen days; the verdict it produced outlives it so a calibration
 * view has something to count. That longer life must not become unbounded growth, so the two fields
 * that come from model output are capped here: a prediction carrying more conditions than
 * `maximumStoredConditions`, or a verdict citing more evidence than `maximumStoredEvidenceRefs`, keeps
 * the first ones and its row records the full counts — a truncated claim that says how much it left out.
 * The evidence a verdict was decided on is still complete for fourteen days in
 * `mi_analysis_prediction_verifications`; the ledger is the long-lived aggregate, not the audit trail.
 */
export const PREDICTION_LEDGER_SHAPE_POLICY = Object.freeze({
  maximumStoredConditions: 8,
  maximumStoredEvidenceRefs: 8
} as const)

/**
 * One judged prediction, kept longer than the conclusion it came from.
 *
 * No prose: a predicate that can be re-evaluated, the verdict it earned, the rule that produced it, the
 * evidence it cited, and the two instants that bound it. `conditionCount` and `evidenceRefCount` are the
 * full counts, so a reader can tell a complete row from a capped one without a flag.
 */
export type PredictionLedgerEntry = Readonly<{
  /** The same id as the prediction it judges; the ledger row outlives that prediction row. */
  predictionId: string
  schemaVersion: 1
  asset: 'BTC' | 'ETH'
  horizonStart: string
  horizonEnd: string
  /** Canonical conditions the verdict was decided on, joined by ` && `; null when none parsed. */
  predicate: string | null
  /** Conditions the prediction carried; larger than the stored predicate when the ledger capped it. */
  conditionCount: number
  status: AnalysisPredictionStatus
  reasonCode: string
  ruleVersion: PredictionVerification['ruleVersion']
  evidenceRefs: readonly string[]
  /** Evidence refs the verdict cited; larger than `evidenceRefs.length` when the ledger capped them. */
  evidenceRefCount: number
  predictionCreatedAt: string
  evaluatedAt: string
}>

/**
 * What the verifier knows and the store cannot derive from the prediction row: the condition the verdict
 * was decided on, and how many conditions it carried. The rest of the ledger row is read off that row
 * when the verdict is written, so the two can never disagree about what was judged.
 */
export type PredictionLedgerCondition = Readonly<{ predicate: string | null; conditionCount: number }>

export type TimelineEntry = Readonly<{
  id: string
  schemaVersion: 1
  eventGroupId: string
  analysisRunId: string | null
  kind: 'event' | 'analysis' | 'review' | 'prediction-update' | 'system'
  status: 'published' | 'stale' | 'superseded'
  occurredAt: string
  summaryRef: string | null
  safeTitle: string
  safeExcerpt: string | null
  /** Language-neutral direction of the analysis this entry publishes, when it has one. */
  direction?: AnalysisConclusionDirection | null
  version: number
}>

export function isMarketAnalysisCanonicalUtc(value: unknown): value is string {
  if (typeof value !== 'string' || !MARKET_ANALYSIS_CONTRACT_POLICY.canonicalUtcMillisPattern.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

export function isMarketAnalysisFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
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
