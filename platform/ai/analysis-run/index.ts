/**
 * 通用分析运行机制的平台入口（A0 骨架）。
 *
 * 运行器只认这里的通用契约与能力注册的钩子；不 import 任何能力/产品。
 */
export * from './contracts/analysisKinds'
export * from './contracts/analysisErrorCodes'
export * from './contracts/analysisRun'
export * from './contracts/analysisEvidence'
export * from './contracts/analysisOutput'
export * from './contracts/analysisOutputShape'
export * from './contracts/analysisReadableText'
export * from './contracts/analysisFailure'
export * from './contracts/analysisSummary'
export * from './contracts/hooks'
export * from './freeze/asOf'
export * from './freeze/hash'
export * from './freeze/reasonCodes'
export * from './freeze/frozenEvidence'
export * from './freeze/snapshotChange'
export * from './freeze/snapshotService'
export * from './freeze/analysisFreezeTriggerGuard'
export * from './run/analysisRuntimePayload'
export * from './run/analysisRuntimeChangeResolver'
export * from './run/analysisLedgerLink'
export * from './run/analysisRunHousekeeping'
export * from './run/upstreamRetry'
export * from './run/repeatedFailureBackoff'
export * from './run/signalAnalysisRequest'
export * from './run/taskHandles'
export * from './run/failureDetail'
export * from './run/staleness'
export * from './run/localModelGuard'
export * from './run/invocationPolicy'
export * from './run/modelResolution'
export * from './run/diagnosticLog'
export * from './run/diagnostics'
export * from './run/service'
export * from './run/termination'
export * from './run/hookRegistry'
export * from './run/authorLane'
export * from './run/lifecycle'
export * from './run/engine'
export * from './run/hooksAnalysisDriver'
export * from './run/goldenConformance'
export * from './run/enqueue'
export {
  createInitialMarketAnalysisRequest,
  createGroupCorrectionRequest,
  initialMarketAnalysisRequestPolicy
} from './run/requestInitialMarketAnalysis'
export type {
  InitialAnalysisCandidate,
  InitialAnalysisEnqueue,
  InitialAnalysisEnqueueInput,
  InitialAnalysisRequestDeps,
  InitialAnalysisRequestOptions,
  InitialAnalysisRequestRefusal,
  InitialAnalysisRequestRepository
} from './run/requestInitialMarketAnalysis'
export { createSignalAnalysisEntry, signalBatchOversizedReasonCode, signalGroupMergeKey } from './run/requestSignalAnalysis'
export type { SignalGroupMergeKeyRules } from './run/requestSignalAnalysis'
export * from './line/registry'
export * from './validation/shapeGuards'
export * from './validation/printedNumbers'
export * from './validation/outputRedaction'
export * from './validation/rules'
export * from './prompt/messages'
export * from './prompt/buildPrompt'
export * from './prompt/modelPayload'
export * from './prompt/profileSection'
export * from './prompt/repair'
export * from './prompt/referenceHandles'
export * from './run/conclusionText'
export * from './run/toolBudget'
export * from './run/interpretationKind'
export * from './run/sourceAgent'
export * from './run/recordBuilders'
export * from './run/snapshotPreparation'
export * from './line/contracts'
export * from './evidence/eventEvidence'
export * from './validation/probabilityCitation'
export * from './prompt/defectRepair'
export * from './prompt/outputLanguage'
export * from './retention/analysisConclusionRetention'
export * from './retention/analysisIoRetention'
export * from './retention/analysisTriggerLedgerRetention'
export * from './retention/predictionLedgerRetention'
export { marketAnalysisAutoRunWorkflowV1 } from './workflows/marketAnalysisAutoRun'
