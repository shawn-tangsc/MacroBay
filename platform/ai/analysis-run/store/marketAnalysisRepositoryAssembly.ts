import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisKind } from '../contracts/analysisKinds'
import type {
  AnalysisSummary, EventGroup, Prediction, PredictionLedgerEntry, PredictionVerification, TimelineEntry
} from '../contracts/analysisOutput'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import { createMarketAnalysisRepository as createBaseRepository, type AnalysisRepository, type AnalysisRepositoryInput, type AnalysisStoreTypes } from './marketAnalysisRepository'
import type { MarketAnalysisSqlite } from './sqlite'
import { marketAnalysisTimelineLimits } from '../read/marketAnalysisTimelineLimits'
import {
  createWorkLogStore,
  createWorkLogWritePoints,
  type WorkLogStore,
  type WorkLogWritePoints
} from '@platform/agent-hall'

export { classifyFreezeFailure, classifyFreezeFailureDetailed, signalFreezeFailureCodes, signalFreezeJobFailedReasonCode, signalTriggerRetryPolicy, marketAnalysisStoragePolicy } from './marketAnalysisRepository'
export type { MarketAnalysisArchiveMetadata } from './records'

export type MarketAnalysisStoreTypes = Readonly<{
  run: AnalysisRun<AnalysisKind, any>
  summary: AnalysisSummary<AnalysisKind, any, any, any>
  eventGroup: EventGroup<any>
  snapshot: EvidenceSnapshot<any, any, any, any>
  prediction: Prediction<any>
  ledger: PredictionLedgerEntry<any>
  verification: PredictionVerification
  timeline: TimelineEntry
  signalEvidence: unknown
  workLogStore: WorkLogStore
  workLogPoints: WorkLogWritePoints
}>

export type MarketAnalysisRepository = AnalysisRepository<MarketAnalysisStoreTypes>

export type MarketAnalysisRepositoryInput = (
  | { filePath: string; storage?: never }
  | { storage: MarketAnalysisSqlite; filePath?: never }
) & Readonly<{
  onWorkLogAppended?: (payload: { maxSeq: number }) => void
  newsJudgementOf?: (itemId: string) => unknown
  runUsagesOf?: (runId: string) => readonly import('@platform/agent-hall/read/workLogRunTokens').RunCallUsage[] | undefined
  readerTimeZoneOf?: () => string
}>

export type MarketAnalysisRepositoryExtension = Readonly<{
  signalEvidence: unknown
  rewriteRefusedError: () => Error
  triggerPolicy: Readonly<{
    moduleIdOfTriggerKey: (triggerKey: string) => string | undefined
    mismatchError: string
    analysisRunLineOf: (triggerKey: string) => string
  }>
}>

let extension: MarketAnalysisRepositoryExtension | undefined

export function registerMarketAnalysisRepositoryExtension(next: MarketAnalysisRepositoryExtension): void {
  extension = Object.freeze({ ...next })
}

export function currentMarketAnalysisRepositoryExtension(): MarketAnalysisRepositoryExtension | undefined {
  return extension
}

export function resetMarketAnalysisRepositoryExtensionForTests(): void {
  extension = undefined
}

export function createMarketAnalysisRepository(input: MarketAnalysisRepositoryInput): MarketAnalysisRepository {
  if (extension === undefined) throw new Error('market-analysis-repository-extension-unconfigured')
  const resolved: AnalysisRepositoryInput<MarketAnalysisStoreTypes & AnalysisStoreTypes> = {
    ...input,
    createWorkLogStore: (database, options) => createWorkLogStore(database, options),
    createWorkLogWritePoints: (writeInput) => createWorkLogWritePoints({
      database: writeInput.database,
      workLog: writeInput.workLog as WorkLogStore,
      ...(writeInput.newsJudgementOf === undefined ? {} : { newsJudgementOf: writeInput.newsJudgementOf })
    }),
    signalEvidence: extension.signalEvidence as AnalysisRepositoryInput<MarketAnalysisStoreTypes>['signalEvidence'],
    rewriteRefusedError: extension.rewriteRefusedError,
    triggerPolicy: extension.triggerPolicy,
    timelinePageItems: marketAnalysisTimelineLimits.pageItems
  }
  return createBaseRepository<MarketAnalysisStoreTypes & AnalysisStoreTypes>(resolved) as MarketAnalysisRepository
}
