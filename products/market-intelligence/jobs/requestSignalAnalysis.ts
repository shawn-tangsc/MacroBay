/**
 * 产品薄装配：信号分析入口形状已迁入 `@platform/ai/analysis-run/run/requestSignalAnalysis`；
 * 这里只保留本产品的策略（原因码表、版本）、模块锚（组键）与能力公开入口的绑定。
 */
import type { EventGroupType, ModuleSignal, ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { signalTriggerKey } from '@capabilities/briefing/browser'
import { itemIdOfStoryKey } from '@capabilities/intelligence'
import type { JobRuntime } from '@platform/jobs'
import {
  queuedReasonCodeOf as platformQueuedReasonCodeOf,
  type SignalAnalysisFreezeJob,
  type SignalAnalysisOutcome as PlatformSignalAnalysisOutcome,
  type SignalAnalysisPolicy as PlatformSignalAnalysisPolicy,
  type SignalAnalysisRepositoryPort,
  type SignalAnalysisRequest as PlatformSignalAnalysisRequest,
  type SignalAnalysisService as PlatformSignalAnalysisService
} from '@platform/ai/analysis-run/run/signalAnalysisRequest'
import {
  createSignalAnalysisEntry,
  signalBatchOversizedReasonCode as platformSignalBatchOversizedReasonCode,
  signalGroupMergeKey as platformSignalGroupMergeKey,
  type SignalGroupMergeKeyRules
} from '@platform/ai/analysis-run/run/requestSignalAnalysis'

import { configureEventGroupPolicy, configuredEventGroupPolicy } from '@platform/ai/analysis-run/run/eventGroupService'
import { phaseForSignalTriggerKey } from '../analysis-runtime/analysisTriggerSourcePolicy'
import { signalRevisionPolicy } from '@platform/ai/analysis-run/run/analysisSignalRevisionPolicy'
import { signalRunRetryPolicy } from '@platform/ai/analysis-run/run/analysisSignalRunRetryPolicy'
import { interpretationKindForGroup } from '@platform/ai/analysis-run/run/interpretationKind'
import { signalWakeCooldownPolicy } from '@platform/ai/analysis-run/run/signalWakeCooldownPolicy'
import { isSignalLedgerError, signalLedgerErrorCodes } from '@capabilities/shared-contracts'
import { queuedSignalEvidence, type SignalWithWindow } from '@capabilities/intelligence'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } = analysisRunJobIds('market-intelligence')

configureEventGroupPolicy({
  version: 'cryptoMarketAnalysisTriggerPolicy.v1',
  mergeWindowMs: 20 * 60 * 1_000,
  reviewWindowMs: 120 * 60 * 1_000
})

export type SignalAnalysisRequest = PlatformSignalAnalysisRequest<SignalWithWindow, EventGroupType>
export type SignalAnalysisOutcome = PlatformSignalAnalysisOutcome
export type SignalAnalysisService = PlatformSignalAnalysisService<SignalWithWindow, EventGroupType>

export const signalBatchOversizedReasonCode = platformSignalBatchOversizedReasonCode

const queuedRuleReasonCodes: readonly Readonly<{ moduleId: string; ruleIdPrefix: string; code: string }>[] = Object.freeze([
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'sharp-move', code: 'market-state-sharp-move' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'range-break', code: 'market-state-range-break' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-flip', code: 'market-state-reading-flip' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-no-match', code: 'market-state-no-match' }),
  Object.freeze({ moduleId: 'news-sentiment', ruleIdPrefix: 'body-missing', code: 'escalated-body-missing' })
])

export const signalAnalysisPolicy: PlatformSignalAnalysisPolicy = Object.freeze({
  version: 'marketAnalysisSignalEntry.v1',
  mergeKeyPrefix: 'signal' as const,
  freezeUnavailableReasonCode: 'signal-freeze-unavailable' as const,
  batchOversizedReasonCode: signalBatchOversizedReasonCode,
  queuedReasonCodes: Object.freeze({ medium: 'signal-medium-triggered', high: 'signal-high-triggered' }),
  queuedRuleReasonCodes
})

/** 这次运行在账本上写哪个「允许」码：规则码优先，没有就是按严重度那个。 */
export function queuedReasonCodeOf(signal: Readonly<Pick<ModuleSignal, 'moduleId' | 'ruleId' | 'severity'>>): string {
  return platformQueuedReasonCodeOf(signal, signalAnalysisPolicy)
}

export function createSignalAnalysisRequest(deps: Readonly<{
  repository: MarketAnalysisRepository
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition' | 'listRuns'>
  now: () => string
  idFactory: () => string
  /** The capability's switch. Off means no group, no row, no queue — "关闭" must leave nothing behind. */
  isEnabled: () => Promise<boolean>
}>): SignalAnalysisService {
  const freezeJob: SignalAnalysisFreezeJob = Object.freeze({
    handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
    definitionIdPrefix: 'market-analysis:signal-freeze:',
    owner: 'product' as const,
    productId: 'market-intelligence',
    title: 'Freeze signal analysis snapshot'
  })
  return createSignalAnalysisEntry<SignalWithWindow, EventGroupType>({
    repository: deps.repository as unknown as SignalAnalysisRepositoryPort<EventGroupType>,
    jobRuntime: deps.jobRuntime,
    now: deps.now,
    idFactory: deps.idFactory,
    isEnabled: deps.isEnabled,
    policy: signalAnalysisPolicy,
    triggerKeyOf: signal => signalTriggerKey(signal.moduleId as ModuleSignalModuleId, signal.ruleId),
    queuedEvidenceOf: signals => queuedSignalEvidence(signals),
    mergeKeyOf: (primary, _groupType, releaseKey) =>
      signalGroupMergeKey(primary.signal.moduleId, primary.signal.observedAt, primary.signal.dedupeKey, releaseKey),
    isStateMachineWakeTriggerKey: triggerKey => triggerKey.startsWith('signal.market-state.range-break-'),
    phaseOf: phaseForSignalTriggerKey,
    interpretationKindOf: (group, moduleId) =>
      interpretationKindForGroup(group, { moduleId }, {
        newsModuleId: 'news-sentiment',
        newsGroupTypes: ['sentiment'],
        hasTriggerSnapshot: eventGroupId => deps.repository.listSnapshots(eventGroupId).some(snapshot => snapshot.trigger !== undefined)
      }),
    itemIdOfStoryKey,
    reviewWindowMs: configuredEventGroupPolicy().reviewWindowMs,
    signalRevisionPolicy,
    signalRunRetryPolicy,
    signalWakeCooldownPolicy,
    isShapeMismatchLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.shapeMismatch),
    isRewriteRefusedLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.rewriteRefused),
    freezeJob
  })
}

const mergeKeyRules: SignalGroupMergeKeyRules = {
  mergeKeyPrefix: signalAnalysisPolicy.mergeKeyPrefix,
  anchorOf: (moduleId, { storyKey, releaseKey }) => {
    const story = typeof storyKey === 'string' && storyKey.startsWith('story:') ? storyKey : undefined
    if (moduleId === 'news-sentiment' && story !== undefined) return story
    const release = typeof releaseKey === 'string' && releaseKey.trim().length > 0 ? releaseKey.trim() : undefined
    if (moduleId === 'macro-calendar' && release !== undefined) return release
    return undefined
  }
}

/**
 * 组键：`<前缀>|<模块 id>|<锚>`。
 *
 * 锚有两档，按模块定：舆情按哪一条新闻、日历发布按哪场发布自己的键，其余模块按 UTC 日。
 */
export function signalGroupMergeKey(moduleId: string, observedAt: string, storyKey?: string, releaseKey?: string): string {
  return platformSignalGroupMergeKey(moduleId, observedAt, mergeKeyRules, {
    ...(storyKey === undefined ? {} : { storyKey }),
    ...(releaseKey === undefined ? {} : { releaseKey })
  })
}
