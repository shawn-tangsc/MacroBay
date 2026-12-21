/**
 * 产品装配壳：运行存储机制已迁入 `platform/ai/analysis-run/store/marketAnalysisRepository.ts`。
 *
 * 平台实现不 import 产品/能力；这里把产品侧的工作记录 store/写点、信号证据编解码、
 * 触发键形状与运行线判据、时间轴页大小注入进去，并保留旧的导出形状给产品调用方。
 */
import type { AnalysisRun, AnalysisSummary, EvidenceSnapshot, EventGroup, Prediction, PredictionLedgerEntry, PredictionVerification, TimelineEntry } from '@capabilities/briefing/browser'
import { ANALYSIS_MODULE_ID_MISMATCH_ERROR, signalModuleIdOfTriggerKey } from '@capabilities/briefing/browser'
import { SignalLedgerError, signalLedgerErrorCodes } from '@capabilities/shared-contracts'
import {
  createMarketAnalysisRepository as createPlatformAnalysisRepository,
  marketAnalysisStoragePolicy as platformStoragePolicy,
  type AnalysisRepository,
  type AnalysisRepositoryInput,
  type AnalysisStoreTypes,
  type MarketAnalysisTimelinePage as PlatformTimelinePage
} from '@platform/ai/analysis-run/store/marketAnalysisRepository'
import type { MarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { marketAnalysisTimelineLimits } from '@platform/ai/analysis-run/read/marketAnalysisTimelineLimits'
import { analysisRunLineOf } from '../service/intelligence/analysis-runtime/analysisTriggerSourcePolicy'
import {
  moduleSignalEvidenceAdapter,
  mostSevereSkippedEvidence,
  parseSignalEvidence,
  signalEvidenceJson,
  type SignalEvidence
} from '@capabilities/intelligence'
import { createWorkLogStore, type WorkLogStore } from './workLogStore'
import { createWorkLogWritePoints, type WorkLogWritePoints } from './workLogWritePoints'

export type { MarketAnalysisArchiveMetadata } from '@platform/ai/analysis-run/store/records'
export { classifyFreezeFailure, classifyFreezeFailureDetailed, signalFreezeFailureCodes, signalFreezeJobFailedReasonCode, signalTriggerRetryPolicy } from '@platform/ai/analysis-run/freeze/reasonCodes'

export const marketAnalysisStoragePolicy = Object.freeze({
  ...platformStoragePolicy,
  owner: 'products/market-intelligence/service/intelligence/store',
  defaultTimelinePageSize: marketAnalysisTimelineLimits.pageItems,
  maximumTimelinePageSize: marketAnalysisTimelineLimits.pageItems
})

export type MarketAnalysisTimelinePage = PlatformTimelinePage<TimelineEntry>

type MarketAnalysisStoreTypes = Readonly<{
  run: AnalysisRun
  summary: AnalysisSummary
  eventGroup: EventGroup
  snapshot: EvidenceSnapshot
  prediction: Prediction
  ledger: PredictionLedgerEntry
  verification: PredictionVerification
  timeline: TimelineEntry
  signalEvidence: SignalEvidence
  workLogStore: WorkLogStore
  workLogPoints: WorkLogWritePoints
}>

export type MarketAnalysisRepository = AnalysisRepository<MarketAnalysisStoreTypes>

type MarketAnalysisRepositoryInput = (
  | { filePath: string; storage?: never }
  | { storage: MarketAnalysisSqlite; filePath?: never }
) & Readonly<{
  /** 殿的实时叫醒：写者提交之后发一次 `{ maxSeq }`（由装配根接平台 IPC）。 */
  onWorkLogAppended?: (payload: { maxSeq: number }) => void
  /** 殿行要的「新闻判定」读取口：由装配处注入；不注入＝殿行只有标题没有结果。 */
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  /** 殿行「这一次花了多少」：逐次模型调用的真实用量。 */
  runUsagesOf?: (runId: string) => readonly import('@platform/agent-hall/read/workLogRunTokens').RunCallUsage[] | undefined
  /** 读者时区：殿行「迟到补跑」由读口按它现算，与时间轴同判据。 */
  readerTimeZoneOf?: () => string
}>

export function createMarketAnalysisRepository(input: MarketAnalysisRepositoryInput): MarketAnalysisRepository {
  const platformInput: AnalysisRepositoryInput<MarketAnalysisStoreTypes> = {
    ...input,
    createWorkLogStore: (database, options) => createWorkLogStore(database, options),
    createWorkLogWritePoints: (writeInput) => createWorkLogWritePoints({
      database: writeInput.database,
      workLog: writeInput.workLog,
      ...(writeInput.newsJudgementOf === undefined
        ? {}
        : { newsJudgementOf: writeInput.newsJudgementOf as (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined })
    }),
    signalEvidence: {
      adapter: moduleSignalEvidenceAdapter,
      parse: parseSignalEvidence,
      json: signalEvidenceJson,
      mostSevereSkipped: (queued) => mostSevereSkippedEvidence(queued as Parameters<typeof mostSevereSkippedEvidence>[0])
    },
    rewriteRefusedError: () => new SignalLedgerError(signalLedgerErrorCodes.rewriteRefused),
    triggerPolicy: {
      moduleIdOfTriggerKey: signalModuleIdOfTriggerKey,
      mismatchError: ANALYSIS_MODULE_ID_MISMATCH_ERROR,
      analysisRunLineOf
    },
    timelinePageItems: marketAnalysisTimelineLimits.pageItems
  }
  return createPlatformAnalysisRepository<MarketAnalysisStoreTypes>(platformInput)
}
