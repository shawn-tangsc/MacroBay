/**
 * intelligence 能力（申猴 · 情报黑市）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-5 搬入实际文件后改为直接导出。manifest 与 lead agent 见 `capability.manifest.ts`。
 */
export {
  INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, intelligenceCapabilityManifest,
  type IntelligenceAgentDeclaration, type IntelligenceCapabilityManifest
} from './capability.manifest'
export {
  buildAssessmentFromImpacts,
  buildNeutralAssessment
} from '../data-sources/application/buildAssessmentFromImpacts'
export {
  DEFAULT_AGGREGATE_SCOPES,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  mapImpactHorizonToSentimentHorizon
} from '../data-sources/application/buildSentimentSignals'
export { aggregateSentimentSignals } from '../data-sources/application/sentimentScoring'
export { resolveCluster } from '../data-sources/application/clusterResolver'
export {
  isTimelineRelevant,
  matchMarketEvent,
  type EventMatchPolicy
} from '../data-sources/application/symbolExposureMatcher'
export { evaluateImpact } from '../data-sources/application/impactRules/impactRuleEngine'
export { evaluateCentralBankRules } from '../data-sources/application/impactRules/centralBankImpactRules'
export { evaluateExchangeAnnouncementRules } from '../data-sources/application/impactRules/exchangeAnnouncementImpactRules'
export { evaluateRegulatorRules } from '../data-sources/application/impactRules/regulatorImpactRules'
export { evaluateStatusIncidentRules } from '../data-sources/application/impactRules/statusIncidentImpactRules'
export {
  SOURCE_CLASSIFIER_VERSION,
  classifyParsedIntelligence,
  enrichDraftWithClassification
} from '../data-sources/application/sourceClassifiers/classifyParsedIntelligence'
export type { ClassifiedSourceEvent } from '../data-sources/application/sourceClassifiers/sourceClassifierTypes'
export type { IntelligenceAssessment } from '../data-sources/schema/intelligenceAssessment'
export { parseImpactEvidence, type IntelligenceImpact } from '../data-sources/schema/intelligenceImpact'
export type {
  IntelligenceDataDomain,
  IntelligenceEventFamily,
  IntelligenceImpactDirection,
  IntelligenceImpactHorizon,
  IntelligenceImpactScopeType,
  IntelligenceLayer,
  IntelligenceReliabilityTier
} from '../data-sources/schema/intelligenceLayer'
export {
  EMPTY_EXPOSURE_SNAPSHOT,
  buildMonitoringScope,
  createEmptyWatchlistScope,
  type IntelligenceExposureSnapshot,
  type IntelligenceWatchlistScope,
  type MonitoringScope
} from '../data-sources/schema/intelligenceRelevanceScope'
export type {
  IntelligenceSentimentAggregate,
  IntelligenceSentimentHorizon,
  IntelligenceSentimentLabel,
  IntelligenceSentimentScope,
  SentimentSignalInput
} from '../data-sources/schema/intelligenceSentiment'
