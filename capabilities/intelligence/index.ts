/**
 * intelligence 能力（申猴 · 情报黑市）的公开入口。
 *
 * S2 已搬入判读层（G11-5）：`judgement/`（评分、聚类、标的关联、影响规则、源分类器）、
 * `schema/`（判读产物形状）、`store/`（判读流水线快照）。跨根读者只经这个入口取，
 * 不深引包内文件（G3）。
 *
 * 两段要分清：
 * - 上面 92 个符号是**本包直出**，真源就在本包文件里；
 * - 最后一段 13 个是**留底座的过渡转发**：`intelligenceLayer` / `intelligenceRelevanceScope`
 *   仍由 `@capabilities/data-sources` 持有（采集侧 sourceAdapter / intelligenceSource /
 *   monitoringScope 都在用，搬过来就是底座反向依赖），canonical 在底座，G11 收口时收回。
 *   这一段只许转发，不许在这里出现第二份形状定义。
 */

/* ── 包声明（身份行与 manifest） ──────────────────────────── */
export {
  INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, intelligenceCapabilityManifest,
  type IntelligenceAgentDeclaration, type IntelligenceCapabilityManifest
} from './capability.manifest'

/* ── 判读单件 ────────────────────────────────────────────── */
export { buildAssessmentFromImpacts, buildNeutralAssessment } from './judgement/buildAssessmentFromImpacts'
export {
  DEFAULT_AGGREGATE_SCOPES,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  mapImpactHorizonToSentimentHorizon
} from './judgement/buildSentimentSignals'
export { aggregateSentimentSignals, scoreSentimentSignal } from './judgement/sentimentScoring'
export { isTimelineRelevant, matchMarketEvent, type EventMatchPolicy } from './judgement/symbolExposureMatcher'
export {
  resolveCluster,
  titleSimilarity,
  type ClusterCandidate,
  type ClusterResolverInput,
  type ClusterResolverResult
} from './judgement/clusterResolver'
export {
  BACKFILL_AGE_MS,
  compareTimelineTimestamps,
  extractPublishedDateFromTitle,
  isBackfillItem,
  mergeProcessingLabels,
  parseProcessingLabels,
  parseTimelineInstant,
  resolveEffectivePublishedAt,
  resolveIsBackfillLabel,
  resolveTimelineTimestamp,
  sanitizeIntelligenceText,
  serializeProcessingLabels,
  type IntelligenceAssessmentStatus,
  type IntelligenceProcessingLabels
} from './judgement/intelligenceItemLabels'

/* ── 影响规则（impactRules/） ────────────────────────────── */
export { evaluateCentralBankRules } from './judgement/impactRules/centralBankImpactRules'
export { evaluateExchangeAnnouncementRules } from './judgement/impactRules/exchangeAnnouncementImpactRules'
export {
  isClassifierSentimentEligible,
  readClassifierImpactHint,
  readClassifierLabels,
  resolveExchangeAnnouncementAction,
  resolveFedPolicyTone,
  resolveRegulatorDirection,
  type ClassifierImpactHint
} from './judgement/impactRules/impactClassifierHint'
export { evaluateImpact } from './judgement/impactRules/impactRuleEngine'
export {
  buildEvidence,
  cloneImpactDraft,
  inflationCoolingImpact,
  inflationHotImpact
} from './judgement/impactRules/impactRuleHelpers'
export type { ImpactRuleInput, ImpactRuleResult } from './judgement/impactRules/impactRuleTypes'
export { evaluateIndustryRules } from './judgement/impactRules/industryImpactRules'
export { evaluateMacroRules } from './judgement/impactRules/macroImpactRules'
export { evaluateMarketStructureRules } from './judgement/impactRules/marketStructureImpactRules'
export { evaluateMicroRules } from './judgement/impactRules/microImpactRules'
export { evaluateRegulatorRules } from './judgement/impactRules/regulatorImpactRules'
export { evaluateStatusIncidentRules } from './judgement/impactRules/statusIncidentImpactRules'

/* ── 源分类器（sourceClassifiers/） ───────────────────────── */
export {
  SOURCE_CLASSIFIER_VERSION,
  classifyParsedIntelligence,
  enrichDraftWithClassification
} from './judgement/sourceClassifiers/classifyParsedIntelligence'
export { classifyExchangeAnnouncement } from './judgement/sourceClassifiers/exchangeAnnouncementClassifier'
export { classifyFedText } from './judgement/sourceClassifiers/fedTextClassifier'
export { classifyMarketStructureMetric } from './judgement/sourceClassifiers/marketStructureMetricClassifier'
export { classifyRegulatorRelevance } from './judgement/sourceClassifiers/regulatorRelevanceClassifier'
export type {
  ClassifiedSourceEvent,
  IntelligenceIgnoredReasonCode,
  SourceClassifierCaveat,
  SourceClassifierInput,
  SourceRelevanceOutcome
} from './judgement/sourceClassifiers/sourceClassifierTypes'
export { classifyStatusIncident } from './judgement/sourceClassifiers/statusIncidentClassifier'

/* ── 判读产物形状（schema/） ────────────────────────────── */
export type { IntelligenceAssessment, IntelligenceAssessmentType } from './schema/intelligenceAssessment'
export {
  parseImpactEvidence,
  type IntelligenceImpact,
  type IntelligenceImpactDraft,
  type IntelligenceImpactEvidence
} from './schema/intelligenceImpact'
export type {
  IntelligenceSentimentAggregate,
  IntelligenceSentimentHorizon,
  IntelligenceSentimentLabel,
  IntelligenceSentimentScope,
  IntelligenceSentimentSignal,
  SentimentSignalInput
} from './schema/intelligenceSentiment'
export {
  HORIZON_MS,
  LABEL_BASE_SCORE,
  LAYER_WEIGHTS,
  SCOPE_WEIGHTS,
  TRUST_WEIGHTS
} from './schema/intelligenceSentiment'
export type { IntelligenceEventCluster, IntelligenceItem } from './schema/intelligenceItem'
export type { MetricIntelligenceEvent } from './schema/intelligenceMetricEvent'

/* ── 判读流水线快照（store/） ────────────────────────────── */
export {
  createEmptyIntelligencePipelineSnapshot,
  createInMemoryIntelligencePipelineStateStorage,
  createIntelligencePipelineJsonStorage,
  normalizeIntelligencePipelineSnapshot,
  readIntelligencePipelineSnapshotSync,
  type IntelligencePipelineSnapshot,
  type IntelligencePipelineStateStorage
} from './store/intelligencePipelineStateStorage'

/* ── 留底座的过渡转发（canonical 在 @capabilities/data-sources，G11 收口时收回） ──
 * 这两件 schema 的消费者在采集底座内部（sourceAdapter / intelligenceSource / monitoringScope /
 * 日历与源定义），随包搬会让 data-sources 反向 import 能力包（G11 红），所以真源留在底座。
 * 这里只转发、不定义形状；下游若能直接改指 @capabilities/data-sources，不经能力包也可以。 */
export type {
  IntelligenceDataDomain,
  IntelligenceEventFamily,
  IntelligenceImpactDirection,
  IntelligenceImpactHorizon,
  IntelligenceImpactScopeType,
  IntelligenceLayer,
  IntelligenceReliabilityTier
} from '@capabilities/data-sources'
export {
  EMPTY_EXPOSURE_SNAPSHOT,
  buildMonitoringScope,
  createEmptyWatchlistScope,
  type IntelligenceExposureSnapshot,
  type IntelligenceWatchlistScope,
  type MonitoringScope
} from '@capabilities/data-sources'
