/**
 * intelligence 模块信号证据与扫描绑定的公开符号转出桶（根 `index.ts` 只转出它）。
 */
export {
  moduleSignalEvidencePolicy,
  signalEvidenceOptions,
  skippedSignalEvidence,
  queuedSignalEvidence,
  mostSevereSkippedEvidence,
  signalEvidenceJson,
  parseSignalEvidence,
  moduleSignalEvidenceAdapter,
  type SignalWithWindow,
  type QueuedSignalEvidence,
  type QueuedSignalEvidenceEntry,
  type SignalEvidence,
  type SkippedSignalEvidence
} from './moduleSignalEvidence'
export {
  createSignalScanRunner,
  planSignalScan,
  type SignalsQueuedNotice,
  type SignalScanBatch,
  type SignalScanPlan,
  type SignalScanRunnerDependencies,
  type MarketStateNotificationDependencies,
  type SignalAnalysisRequest,
  type SignalAnalysisOutcome
} from './signalScanRunner'
export { createRuntimeSignalScanRunner } from './signalScanWiring'
