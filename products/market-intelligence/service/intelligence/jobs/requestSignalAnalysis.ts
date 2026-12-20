import type { EventGroupType, ModuleSignal, ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { signalTriggerKey } from '@capabilities/briefing/browser'
import { itemIdOfStoryKey } from '@capabilities/intelligence'
import type { JobRuntime } from '@platform/jobs'
import {
  createSignalAnalysisRequest as platformCreateSignalAnalysisRequest,
  queuedReasonCodeOf as platformQueuedReasonCodeOf,
  type SignalAnalysisFreezeJob,
  type SignalAnalysisOutcome as PlatformSignalAnalysisOutcome,
  type SignalAnalysisPolicy as PlatformSignalAnalysisPolicy,
  type SignalAnalysisRepositoryPort,
  type SignalAnalysisRequest as PlatformSignalAnalysisRequest,
  type SignalAnalysisService as PlatformSignalAnalysisService
} from '@platform/ai/analysis-run/run/signalAnalysisRequest'

import { eventGroupPolicy } from '../analysis/eventGroupService'
import { phaseForSignalTriggerKey } from '../analysis/analysisTriggerSourcePolicy'
import { signalRevisionPolicy } from '@platform/ai/analysis-run/run/analysisSignalRevisionPolicy'
import { signalRunRetryPolicy } from '@platform/ai/analysis-run/run/analysisSignalRunRetryPolicy'
import { interpretationKindForGroup } from '@platform/ai/analysis-run/run/interpretationKind'
import { signalWakeCooldownPolicy } from '@platform/ai/analysis-run/run/signalWakeCooldownPolicy'
import { isSignalLedgerError, signalLedgerErrorCodes } from '@capabilities/shared-contracts'
import { queuedSignalEvidence, type SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'

/**
 * 最后一跳的接收端：把一条模块信号变成一次可排队的分析。
 *
 * 机制在平台 `platform/ai/analysis-run/run/signalAnalysisRequest`；这个文件只保留产品侧策略、
 * 端口接线与旧导出，保证现有调用方和用例不变。行先写、后入队：入队失败立刻把这一行翻成
 * `skipped` + `signal-freeze-unavailable`——没花出去的调用不能算花掉。
 *
 * 不在这里做的事：不判阈值、不判去重、不判额度、不做单飞以外的合并（由扫描层/闸门负责）。
 */

export type SignalAnalysisRequest = PlatformSignalAnalysisRequest<SignalWithWindow, EventGroupType>
export type SignalAnalysisOutcome = PlatformSignalAnalysisOutcome
export type SignalAnalysisService = PlatformSignalAnalysisService<SignalWithWindow, EventGroupType>

/**
 * 一批信号的证据超过 `maximumMemberKeys` 时的具名原因（2026-12-02）。
 *
 * 这一行是**兜底留痕**：切批之后不该再出现；出现就等于「切批被改坏」或「有人又拼了一个超大批次」，
 * 时间轴上要能读到这句话，而不是像当天那样连一行都没有。
 */
export const signalBatchOversizedReasonCode = 'signal-batch-oversized' as const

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
  return platformCreateSignalAnalysisRequest<SignalWithWindow, EventGroupType>({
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
    reviewWindowMs: eventGroupPolicy.reviewWindowMs,
    signalRevisionPolicy,
    signalRunRetryPolicy,
    signalWakeCooldownPolicy,
    isShapeMismatchLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.shapeMismatch),
    isRewriteRefusedLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.rewriteRefused),
    freezeJob
  })
}

/**
 * 组键：`<前缀>|<模块 id>|<锚>`。
 *
 * 锚有两档，按模块定：
 * - **舆情**：锚是**哪一条新闻**（信号自己的去重键 `story:<日>:<itemId>`），一条新闻一个组。
 * - **日历发布**：锚是这场发布自己的键（`eventKey`），首份与复盘自然同组、换一场就是新组。
 * - **其余模块**：锚是 UTC 日（一天一组，行为不变）。
 */
export function signalGroupMergeKey(moduleId: string, observedAt: string, storyKey?: string, releaseKey?: string): string {
  const story = typeof storyKey === 'string' && storyKey.startsWith('story:') ? storyKey : undefined
  if (moduleId === 'news-sentiment' && story !== undefined) {
    return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, story].join('|')
  }
  const release = typeof releaseKey === 'string' && releaseKey.trim().length > 0 ? releaseKey.trim() : undefined
  if (moduleId === 'macro-calendar' && release !== undefined) {
    return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, release].join('|')
  }
  return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, observedAt.slice(0, 10)].join('|')
}
