/**
 * 情报写管线（`application/intelligencePipeline.ts`）的注入端口与结构化形状。
 *
 * 数据形状的唯一一份在 `capabilities/intelligence/schema/`（G11-5 按符号切，2026-12-19）；
 * G11 禁止 data-sources 反向 import 能力包，因此这里只承载管线读写所必需的结构化镜像，
 * 判读函数与常量全部由产品装配经 `IntelligencePipelineJudgementPort` 注入。
 * 产品壳绑定处的类型检查保证两边形状逐字段一致。
 */
import type { IntelligenceSourceAdapter, NormalizedIntelligenceItemDraft, ParsedIntelligenceRecord } from '../adapters/sourceAdapter'
import type {
  IntelligenceDataDomain,
  IntelligenceEventFamily,
  IntelligenceImpactDirection,
  IntelligenceImpactHorizon,
  IntelligenceImpactScopeType,
  IntelligenceLayer
} from '../schema/intelligenceLayer'
import type {
  MetricComparisonBasis,
  MetricEventKind,
  MetricSurpriseDirection
} from '../schema/intelligenceMetricEvent'
import type { IntelligenceItemRevision } from '../schema/intelligenceRecord'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'

export type PipelineEventClusterStatus = 'open' | 'updated' | 'resolved' | 'archived'

export type PipelineEventClusterType =
  | 'announcement'
  | 'incident'
  | 'macro-event'
  | 'regulatory-event'
  | 'news-event'

export type PipelineEventCluster = {
  clusterId: string
  clusterKey: string
  clusterType: PipelineEventClusterType
  title: string
  primaryItemId: string
  primarySourceId: string
  status: PipelineEventClusterStatus
  firstPublishedAt?: string
  lastPublishedAt?: string
  lastDetectedAt: string
  relatedSymbolsJson?: string
  relatedSourceIdsJson?: string
  clusterVersion: string
}

export type PipelineItemTimelineStatus = 'new' | 'evaluated' | 'alerted' | 'suppressed' | 'archived'

export type PipelineItem = {
  itemId: string
  clusterId?: string
  primaryRawRecordId: string
  canonicalDedupeKey: string
  sourceId: string
  eventType: string
  title: string
  summary?: string
  url?: string
  sourceCategory: string
  sourceTrust: string
  publishedAt?: string
  detectedAt: string
  language?: string
  entitiesJson?: string
  symbolsJson?: string
  severityHint?: 'info' | 'warning' | 'critical'
  processingLabelsJson?: string
  timelineStatus: PipelineItemTimelineStatus
  normalizerVersion: string
}

export type PipelineAssessmentType = 'rule' | 'ai'

export type PipelineAssessment = {
  assessmentId: string
  itemId: string
  clusterId?: string
  assessmentType: PipelineAssessmentType
  matchedExposureJson?: string
  matchedWatchlistJson?: string
  direction?: 'bullish' | 'bearish' | 'neutral' | 'mixed'
  strength?: number
  confidence?: number
  horizon?: 'minutes' | 'intraday' | 'swing' | 'long-term'
  sentimentScore?: number
  sentimentLabel?: 'positive' | 'negative' | 'neutral' | 'mixed'
  reasoningJson?: string
  riskNotesJson?: string
  alertDecision: 'notify' | 'timeline-only' | 'suppress'
  riskProfileVersion?: string
  watchlistVersion?: string
  portfolioSnapshotVersion?: string
  policyVersion?: string
  effectiveRevisionId?: string
  engineVersion: string
  createdAt: string
}

export type PipelineImpact = {
  impactId: string
  itemId: string
  clusterId?: string
  metricEventId?: string
  layer: IntelligenceLayer
  scopeType: IntelligenceImpactScopeType
  scopeKey: string
  direction: IntelligenceImpactDirection
  magnitude: 1 | 2 | 3 | 4 | 5
  confidence: number
  horizon: IntelligenceImpactHorizon
  reasoning: string
  evidenceJson: string
  ruleId: string
  ruleVersion: string
  createdAt: string
}

export type PipelineImpactDraft = Omit<
  PipelineImpact,
  'impactId' | 'itemId' | 'clusterId' | 'metricEventId' | 'createdAt'
>

export type PipelineMetricEvent = {
  metricEventId: string
  itemId: string
  sourceId: string
  metricKey: string
  metricName: string
  metricKind: MetricEventKind
  actual: number
  forecast?: number
  previous?: number
  unit?: string
  period?: string
  releaseTime: string
  comparisonBasis: MetricComparisonBasis
  surpriseDirection: MetricSurpriseDirection
  surpriseMagnitude?: number
  rawValueJson?: string
  metricVersion: string
}

export type PipelineSentimentScope =
  | 'market-wide'
  | 'risk-assets'
  | 'crypto-market'
  | 'sector'
  | 'symbol'
  | 'watchlist'
  | 'active-position'
  | 'exchange'

export type PipelineSentimentHorizon = '15m' | '1h' | '4h' | '24h'

export type PipelineSentimentLabel = 'positive' | 'negative' | 'neutral' | 'mixed'

export type PipelineSentimentAggregate = {
  aggregateId: string
  scopeType: PipelineSentimentScope
  scopeKey: string
  horizon: PipelineSentimentHorizon
  aggregateScore: number
  aggregateLabel: PipelineSentimentLabel
  confidence?: number
  signalCount: number
  supportingItemIdsJson: string
  sourceGroupBreakdownJson?: string
  supportingClusterIdsJson?: string
  layerBreakdownJson?: string
  directionBreakdownJson?: string
  supportingImpactIdsJson?: string
  updatedAt: string
  aggregateVersion: string
}

export type PipelineSentimentSignal = {
  signalId: string
  itemId: string
  clusterId?: string
  assessmentId?: string
  impactId?: string
  effectiveRevisionId?: string
  scopeType: PipelineSentimentScope
  scopeKey: string
  horizon: PipelineSentimentHorizon
  sourceGroup: string
  sentimentLabel: PipelineSentimentLabel
  strength?: number
  confidence?: number
  trustLevel: 'high' | 'medium' | 'low'
  layer?: IntelligenceLayer
  direction?: IntelligenceImpactDirection
  magnitude?: number
  reasoning?: string
  evidenceJson?: string
  createdAt: string
}

export type PipelineSnapshot = {
  items: PipelineItem[]
  clusters: PipelineEventCluster[]
  revisions: IntelligenceItemRevision[]
  assessments: PipelineAssessment[]
  sentimentSignals: PipelineSentimentSignal[]
  sentimentAggregates: PipelineSentimentAggregate[]
  metricEvents: PipelineMetricEvent[]
  impacts: PipelineImpact[]
  updatedAt: string
}

export type PipelineStateStorage = {
  read: () => Promise<PipelineSnapshot>
  write: (snapshot: PipelineSnapshot) => Promise<void>
}

export type PipelineAssessmentStatus =
  | 'pending'
  | 'queued'
  | 'evaluating'
  | 'evaluated'
  | 'failed'
  | 'model-not-ready'

export type PipelineProcessingLabels = {
  isBackfill?: boolean
  assessmentStatus?: PipelineAssessmentStatus
  assessmentErrorCode?: string
  intelligenceLayer?: IntelligenceLayer
  dataDomain?: IntelligenceDataDomain
  eventFamily?: IntelligenceEventFamily
  eventSubtype?: string
  metricEventId?: string
  relevanceOutcome?: 'ignore' | 'context-only' | 'full-intelligence'
  sentimentEligible?: boolean
  classifierCaveats?: Array<
    | 'low-classifier-confidence'
    | 'asset-scope-fallback'
    | 'proxy-metric'
    | 'contrarian-metric'
    | 'generic-source-parser'
  >
  impactHintJson?: string
}

export type PipelineSourceClassification = {
  outcome: 'ignore' | 'context-only' | 'full-intelligence'
  eventSubtype: string
  confidence: number
  entities?: string[]
  symbols?: string[]
  affectedScopes: Array<{ type: string; id: string }>
  sentimentEligible: boolean
  impactHint?: {
    direction?: 'bullish' | 'bearish' | 'neutral' | 'mixed'
    reasonCode?: string
    horizon?: 'intraday' | '1d' | '1w' | '1m'
  }
  ignoredReasonCode?: import('../schema/intelligenceRecord').IntelligenceIgnoredReasonCode
  caveats: Array<
    | 'low-classifier-confidence'
    | 'asset-scope-fallback'
    | 'proxy-metric'
    | 'contrarian-metric'
    | 'generic-source-parser'
  >
}

export type PipelineClusterCandidate = {
  sourceId: string
  sourceGroup: string
  clusterType: PipelineEventClusterType
  clusterKey: string
  title: string
  publishedAt?: string
  detectedAt: string
  entities: string[]
  /** 落库 item 实际持有的实体（存量更新时沿用旧 entitiesJson；缺省 = entities）。 */
  itemEntities?: readonly string[]
  itemId: string
  trustLevel: 'high' | 'medium' | 'low'
}

/** 聚类索引：按批构建一次，归一时每条 draft 复用它，避免每次全量扫描 clusters/items。 */
export type PipelineClusterResolverIndex = {
  resolve: (candidate: PipelineClusterCandidate) => {
    cluster: PipelineEventCluster
    created: boolean
  }
}

export type PipelineEventSourceHealth = Readonly<{
  sourceId: string
  runtimeStatus: 'healthy' | 'degraded' | 'failed' | 'paused'
  consecutiveFailures: number
  lastSuccessAt?: string
  lastFailureAt?: string
}>

export type PipelineEventPublisher = {
  publishItemCreated: (item: PipelineItem) => Promise<void>
  publishClusterUpdated: (cluster: PipelineEventCluster) => Promise<void>
  publishImpactCreated: (input: {
    impact: PipelineImpact
    item: PipelineItem
    title: string
    summary?: string
  }) => Promise<void>
  publishSentimentUpdated: (input: {
    aggregate: PipelineSentimentAggregate
    previous?: PipelineSentimentAggregate
  }) => Promise<void>
  publishSourceHealthChanged: (input: {
    health: PipelineEventSourceHealth
    previousStatus?: PipelineEventSourceHealth['runtimeStatus']
  }) => Promise<void>
}

/** 判读侧注入：函数与常量的唯一实现仍在 `capabilities/intelligence`，这里只声明端口。 */
export type IntelligencePipelineJudgementPort = {
  readonly newsSentimentSourceIds: readonly string[]
  readonly sourceClassifierVersion: string
  readonly defaultAggregateScopes: ReadonlyArray<{
    scopeType: PipelineSentimentScope
    scopeKey: string
  }>
  parseProcessingLabels: (value?: string) => PipelineProcessingLabels
  serializeProcessingLabels: (labels: PipelineProcessingLabels) => string | undefined
  mergeProcessingLabels: (
    current: PipelineProcessingLabels | undefined,
    patch: PipelineProcessingLabels
  ) => PipelineProcessingLabels
  resolveIsBackfillLabel: (input: {
    publishedAt?: string
    detectedAt: string
    intelligenceLayer?: IntelligenceLayer
    eventFamily?: IntelligenceEventFamily
  }) => boolean
  classifyParsedIntelligence: (input: {
    sourceId: string
    draft: NormalizedIntelligenceItemDraft
    parsed: ParsedIntelligenceRecord
  }) => PipelineSourceClassification
  enrichDraftWithClassification: (
    draft: NormalizedIntelligenceItemDraft,
    classification: PipelineSourceClassification
  ) => NormalizedIntelligenceItemDraft
  resolveCluster: (input: {
    candidate: PipelineClusterCandidate
    existingClusters: PipelineEventCluster[]
    existingItems: PipelineItem[]
  }) => { cluster: PipelineEventCluster; created: boolean }
  /** 按状态建一次索引，供一批归一化逐条查询；语义与 `resolveCluster` 相同。 */
  createClusterResolverIndex: (input: {
    existingClusters: readonly PipelineEventCluster[]
    existingItems: readonly PipelineItem[]
  }) => PipelineClusterResolverIndex
  evaluateImpact: (input: {
    item: PipelineItem
    metricEvent?: PipelineMetricEvent
    sourceDefinition: IntelligenceSourceDefinition
  }) => readonly PipelineImpactDraft[]
  buildAssessmentFromImpacts: (input: {
    itemId: string
    clusterId?: string
    effectiveRevisionId?: string
    impacts: PipelineImpact[]
    assessmentCount: number
  }) => PipelineAssessment
  buildNeutralAssessment: (input: {
    itemId: string
    clusterId?: string
    effectiveRevisionId?: string
    assessmentCount: number
  }) => PipelineAssessment
  mapImpactHorizonToSentimentHorizon: (
    horizon: PipelineImpact['horizon']
  ) => PipelineSentimentSignal['horizon']
  buildSentimentSignalFromImpact: (
    impact: PipelineImpact,
    item: PipelineItem,
    assessment: PipelineAssessment,
    horizon: PipelineSentimentSignal['horizon']
  ) => PipelineSentimentSignal
  buildSentimentSignalFromAssessment: (
    assessment: PipelineAssessment,
    item: PipelineItem,
    scopeType: PipelineSentimentScope,
    scopeKey: string,
    horizon: PipelineSentimentHorizon
  ) => PipelineSentimentSignal
  aggregateSentimentSignals: (input: {
    scopeType: PipelineSentimentScope
    scopeKey: string
    horizon: PipelineSentimentHorizon
    signals: PipelineSentimentSignal[]
  }) => PipelineSentimentAggregate
  createEmptySnapshot: () => PipelineSnapshot
}

export type IntelligencePipelineAdapterLookup = (
  sourceId: string
) => IntelligenceSourceAdapter | undefined
