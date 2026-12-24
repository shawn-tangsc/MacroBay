/**
 * 平台装配给分析运行器注入的能力读口绑定（§4.1.20.4）。
 *
 * `platform/ai/analysis-run` 自身不得 import 能力层或产品层；需要能力读口的地方由装配层
 * 从这里消费生成的 `capabilityReadPorts`，把读口绑成 AR 需要的端口再交给产品调用方。
 */
import { randomUUID } from 'node:crypto'

import { capabilityReadPorts } from '@capabilities/generated/capabilityReadPorts'
import {
  createAnalysisChangeResolver as createPlatformAnalysisChangeResolver,
  type ChangeItemReader,
  type ChangePipeline,
  type ChangeResolution,
  type ChangeSeverityDecision,
  type ChangeSeverityInput,
  type ChangeSeverityPort,
  type ChangeResolverDeps
} from '@platform/ai/analysis-run/run/analysisRuntimeChangeResolver'
import type { AnalysisChange } from '@platform/ai/analysis-run/run/eventGroupService'
import type { EventGroup } from '@platform/ai/analysis-run/contracts/analysisOutput'
import type { AnalysisTriggerSource } from '@platform/ai/analysis-run/run/analysisTriggerSourcePolicy'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { createAnalysisRunEnqueuerForProduct } from '@platform/ai/analysis-run/run/analysisRunEnqueue'
import {
  createGroupCorrectionRequest as platformCreateGroupCorrectionRequest,
  createInitialMarketAnalysisRequest as platformCreateInitialMarketAnalysisRequest,
  type AnalysisDiagnosticLog,
  type InitialAnalysisCandidate,
  type InitialAnalysisRequestRepository
} from '@platform/ai/analysis-run/run/requestInitialMarketAnalysis'
import type { JobRuntime } from '@platform/jobs'
import type { AnalysisPhase } from '@platform/ai/analysis-run/contracts/analysisRun'
import { configureEventGroupPolicy, configuredEventGroupPolicy, type EventGroupPolicy } from '@platform/ai/analysis-run/run/eventGroupService'
import { interpretationKindForGroup } from '@platform/ai/analysis-run/run/interpretationKind'
import { signalRevisionPolicy } from '@platform/ai/analysis-run/run/analysisSignalRevisionPolicy'
import { signalRunRetryPolicy } from '@platform/ai/analysis-run/run/analysisSignalRunRetryPolicy'
import { signalWakeCooldownPolicy } from '@platform/ai/analysis-run/run/signalWakeCooldownPolicy'
import {
  createSignalAnalysisRequest as platformCreateSignalAnalysisRequest,
  queuedReasonCodeOf as platformQueuedReasonCodeOf,
  type SignalAnalysisEntryLike,
  type SignalAnalysisPolicy,
  type SignalAnalysisRepositoryPort,
  type SignalAnalysisRequest as PlatformSignalAnalysisRequest,
  type SignalAnalysisService
} from '@platform/ai/analysis-run/run/signalAnalysisRequest'
import {
  signalGroupMergeKey as platformSignalGroupMergeKey,
  type SignalGroupMergeKeyRules
} from '@platform/ai/analysis-run/run/requestSignalAnalysis'

/** 情报能力的严重度读口（纯判定函数，运行时由能力包注入）。 */
type NewsSeverityReads = Readonly<{
  isNewsSeveritySource: (sourceId: string) => boolean
  decideItemTriggerSeverity: (item: ChangeSeverityInput, verdict?: unknown) => ChangeSeverityDecision
}>

function newsSeverityReads(): NewsSeverityReads {
  const entry = capabilityReadPorts.find((candidate) => candidate.capabilityId === 'intelligence')
  if (entry === undefined) throw new Error('analysis-change-resolver-intelligence-read-port-missing')
  return entry.readPorts as unknown as NewsSeverityReads
}

/**
 * 条目的严重度端口：新闻来源判定与严重度决定来自情报读口；「最后一次情绪判定」只走调用方
 * 注入的 reader（读不到就当还没判，与能力包 `readLatestNewsSentiment` 同义）。
 */
function newsSeverityPort<TVerdict>(): ChangeSeverityPort<TVerdict> {
  const reads = newsSeverityReads()
  return {
    isNewsSeveritySource: reads.isNewsSeveritySource,
    decideItemTriggerSeverity: (item, verdict) => reads.decideItemTriggerSeverity(item, verdict),
    readLatestVerdict: (reader, itemId, asOf) => {
      try { return reader?.(itemId, asOf) } catch { return undefined }
    }
  }
}

export type AnalysisChangeResolverWiring<TVerdict, TDomain extends string, TGroupType extends string = string> = Readonly<{
  pipeline: ChangePipeline
  /** 按 itemId 读持久化完整条目的读口；给了就只认它（内存只是缓存）。 */
  readItem?: ChangeItemReader
  /** 读「最后一次情绪判定」的 reader；缺省时按尚未判定处理。 */
  latestNewsSentiment?: (itemId: string, asOf: string) => TVerdict | undefined
  now: () => string
  log?: ChangeResolverDeps<TVerdict, TDomain, TGroupType>['log']
  /** 域判定规则由能力包/装配注入（平台不内置领域词表）。 */
  resolveItemDomain: ChangeResolverDeps<TVerdict, TDomain, TGroupType>['resolveItemDomain']
  /** 按条解读时新闻条目的域。 */
  newsItemDomain: TDomain
  /** 域 → 事件组类型；缺省按同名域直通。 */
  groupTypeOf?: (domain: TDomain) => TGroupType
}>

/**
 * 分析运行的变化解析器：机制在平台 `analysis-run`，严重度端口从生成的 `capabilityReadPorts`
 * 取情报读口；领域词表与新闻域由调用方注入。行为与产品旧壳逐项一致。
 */
export function createAnalysisChangeResolverForProduct<TVerdict, TDomain extends string, TGroupType extends string = string>(
  deps: AnalysisChangeResolverWiring<TVerdict, TDomain, TGroupType>
): (payload: unknown, intent?: 'market' | 'news') => Promise<ChangeResolution<AnalysisChange<TDomain, TGroupType>>> {
  return createPlatformAnalysisChangeResolver<TVerdict, TDomain, TGroupType>({
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    ...(deps.latestNewsSentiment === undefined ? {} : { latestVerdict: deps.latestNewsSentiment }),
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    resolveItemDomain: deps.resolveItemDomain,
    newsItemDomain: deps.newsItemDomain,
    groupTypeOf: deps.groupTypeOf ?? (domain => domain as unknown as TGroupType),
    severity: newsSeverityPort<TVerdict>()
  })
}

/** 分析请求入口的产品身份：作业 id 派生、组/拒绝 id 前缀与冻结作业标题（由产品装配注入）。 */
export type AnalysisInitialRequestIdentity<TGroupType extends string = string> = Readonly<{
  productId: string
  definitionIdPrefix: string
  familyGroupType: TGroupType
  eventGroupIdPrefix: string
  refusalIdPrefix: string
  freezeJobTitleOf: (input: Readonly<{ analysisPhase: string }>) => string
}>

export type MarketAnalysisCandidateItem = InitialAnalysisCandidate & Readonly<{
  sourceId: string
  sourceTrust?: string
  publishedAt?: string
  processingLabelsJson?: string
}>

/** 市场分析的条目资格：新闻归按条解读线；数据条目要有判定与发布时间，且判定够格进情报。 */
function isMarketAnalysisCandidate(item: MarketAnalysisCandidateItem): boolean {
  if (newsSeverityReads().isNewsSeveritySource(item.sourceId)) return false
  if (item.sourceTrust !== 'high' || !item.publishedAt) return false
  try {
    const labels = JSON.parse(item.processingLabelsJson ?? '{}')
    return labels.relevanceOutcome === 'full-intelligence' && labels.sentimentEligible === true
  } catch { return false }
}

function freezeEnqueuerOf<TGroupType extends string>(
  deps: Readonly<{ repository: InitialAnalysisRequestRepository<TGroupType>; jobRuntime: JobRuntime; now: () => string }>,
  identity: AnalysisInitialRequestIdentity<TGroupType>
) {
  return createAnalysisRunEnqueuerForProduct({
    jobRuntime: deps.jobRuntime,
    repository: deps.repository,
    now: deps.now,
    productId: identity.productId,
    definitionIdPrefix: identity.definitionIdPrefix,
    titleOf: identity.freezeJobTitleOf
  })
}

/**
 * 首次分析/重新分析的条目入口：机制在平台 `analysis-run`，条目资格用生成的 intelligence 读口判，
 * 触发键解析与实际产品身份由装配注入。
 */
export function createInitialAnalysisRequestForProduct<TItem extends MarketAnalysisCandidateItem, TGroupType extends string>(
  deps: Readonly<{
    repository: InitialAnalysisRequestRepository<TGroupType>
    jobRuntime: JobRuntime
    listItems: () => readonly TItem[]
    log?: AnalysisDiagnosticLog
    createGroup: (itemId: string) => EventGroup<TGroupType> | Promise<EventGroup<TGroupType>>
    now: () => string
    isEnabled?: () => Promise<boolean>
  }>,
  wiring: Readonly<{
    identity: AnalysisInitialRequestIdentity<TGroupType>
    resolveTriggerKey: (source: AnalysisTriggerSource, mode: 'initial' | 'refresh', slot?: string) => string
  }>
) {
  const { identity } = wiring
  return platformCreateInitialMarketAnalysisRequest<TItem, TGroupType>({
    repository: deps.repository,
    jobRuntime: deps.jobRuntime,
    listItems: deps.listItems,
    isEligible: isMarketAnalysisCandidate,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    createGroup: deps.createGroup,
    now: deps.now,
    ...(deps.isEnabled === undefined ? {} : { isEnabled: deps.isEnabled }),
    resolveTriggerKey: wiring.resolveTriggerKey,
    enqueue: freezeEnqueuerOf(deps, identity),
    freezeSnapshotJobId: analysisRunJobIds(identity.productId).freezeSnapshot,
    familyGroupType: identity.familyGroupType,
    newEventGroupId: () => `${identity.eventGroupIdPrefix}${randomUUID()}`,
    newRefusalId: () => `${identity.refusalIdPrefix}${randomUUID()}`
  })
}

/** 按组重新生成入口：机制在平台 `analysis-run`，冻结作业身份由装配注入。 */
export function createGroupCorrectionRequestForProduct<TGroupType extends string>(
  deps: Readonly<{
    repository: InitialAnalysisRequestRepository<TGroupType>
    jobRuntime: JobRuntime
    now: () => string
    log?: AnalysisDiagnosticLog
    isEnabled?: () => Promise<boolean>
  }>,
  identity: AnalysisInitialRequestIdentity<TGroupType>
) {
  return platformCreateGroupCorrectionRequest<TGroupType>({
    repository: deps.repository,
    jobRuntime: deps.jobRuntime,
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    ...(deps.isEnabled === undefined ? {} : { isEnabled: deps.isEnabled }),
    enqueue: freezeEnqueuerOf(deps, identity),
    freezeSnapshotJobId: analysisRunJobIds(identity.productId).freezeSnapshot,
    newRefusalId: () => `${identity.refusalIdPrefix}${randomUUID()}`
  })
}

export type SignalAnalysisMergeKeyRules = Readonly<{
  mergeKeyPrefix: string
  /** 新闻按哪一条：`story:` / `item:` 前缀的 dedupeKey 直接当锚（无 storyKey 的新闻用 item:<itemId>）。 */
  storyAnchor: Readonly<{ moduleId: string; prefixes: readonly string[] }>
  /** 日历按哪场发布：releaseKey 非空时当锚。 */
  releaseAnchorModuleId: string
}>

/** 信号分析入口的产品接线：身份、策略数据与能力公开函数由产品装配注入。 */
export type SignalAnalysisRequestWiring<TEntry extends SignalAnalysisEntryLike = SignalAnalysisEntryLike, TGroupType extends string = string> = Readonly<{
  productId: string
  freezeDefinitionIdPrefix: string
  freezeTitle: string
  eventGroupPolicy: EventGroupPolicy
  policy: SignalAnalysisPolicy
  mergeKeyRules: SignalAnalysisMergeKeyRules
  stateMachineWakeTriggerKeyPrefix: string
  interpretation: Readonly<{ newsModuleId: string; newsGroupTypes: readonly TGroupType[] }>
  triggerKeyOf: (signal: Readonly<{ moduleId: string; ruleId: string }>) => string | undefined
  queuedEvidenceOf: (signals: readonly TEntry[]) => unknown
  itemIdOfStoryKey: (dedupeKey: string) => string | undefined
  phaseOf: (triggerKey: string) => AnalysisPhase
  isShapeMismatchLedgerError: (error: unknown) => boolean
  isRewriteRefusedLedgerError: (error: unknown) => boolean
}>

function mergeKeyRulesOf(rules: SignalAnalysisMergeKeyRules): SignalGroupMergeKeyRules {
  return {
    mergeKeyPrefix: rules.mergeKeyPrefix,
    anchorOf: (moduleId, { storyKey, releaseKey }) => {
      const story = typeof storyKey === 'string'
        && rules.storyAnchor.prefixes.some((prefix) => storyKey.startsWith(prefix))
        ? storyKey
        : undefined
      if (moduleId === rules.storyAnchor.moduleId && story !== undefined) return story
      const release = typeof releaseKey === 'string' && releaseKey.trim().length > 0 ? releaseKey.trim() : undefined
      if (moduleId === rules.releaseAnchorModuleId && release !== undefined) return release
      return undefined
    }
  }
}

/** 测试与产品装配共用的组键拼法（`<前缀>|<模块>|<锚>`）。 */
export function signalGroupMergeKeyForProduct(
  wiring: Pick<SignalAnalysisRequestWiring, 'mergeKeyRules'>,
  moduleId: string,
  observedAt: string,
  storyKey?: string,
  releaseKey?: string
): string {
  return platformSignalGroupMergeKey(moduleId, observedAt, mergeKeyRulesOf(wiring.mergeKeyRules), {
    ...(storyKey === undefined ? {} : { storyKey }),
    ...(releaseKey === undefined ? {} : { releaseKey })
  })
}

/** 账本允许码：规则码优先，否则按严重度（纯机制，策略表由产品注入）。 */
export function signalQueuedReasonCodeOf(
  wiring: Pick<SignalAnalysisRequestWiring, 'policy'>,
  signal: Readonly<{ moduleId: string; ruleId: string; severity: string }>
): string {
  return platformQueuedReasonCodeOf(signal, wiring.policy)
}

/**
 * 信号分析入口：机制在平台 `analysis-run`，产品策略/能力函数由装配注入；冻结作业身份由 productId 派生。
 */
export function createSignalAnalysisRequestForProduct<
  TEntry extends SignalAnalysisEntryLike = SignalAnalysisEntryLike,
  TGroupType extends string = string
>(
  deps: Readonly<{
    repository: SignalAnalysisRepositoryPort<TGroupType> & Readonly<{
      listSnapshots: (eventGroupId: string) => readonly Readonly<{ trigger?: unknown }>[]
    }>
    jobRuntime: Parameters<typeof platformCreateSignalAnalysisRequest<TEntry, TGroupType>>[0]['jobRuntime']
    now: () => string
    idFactory: () => string
    isEnabled: () => Promise<boolean>
  }>,
  wiring: SignalAnalysisRequestWiring<TEntry, TGroupType>
): SignalAnalysisService<TEntry, TGroupType> {
  configureEventGroupPolicy(wiring.eventGroupPolicy)
  return platformCreateSignalAnalysisRequest<TEntry, TGroupType>({
    repository: deps.repository,
    jobRuntime: deps.jobRuntime,
    now: deps.now,
    idFactory: deps.idFactory,
    isEnabled: deps.isEnabled,
    policy: wiring.policy,
    triggerKeyOf: wiring.triggerKeyOf,
    queuedEvidenceOf: wiring.queuedEvidenceOf,
    mergeKeyOf: (primary, _groupType, releaseKey) =>
      signalGroupMergeKeyForProduct(wiring, primary.signal.moduleId, primary.signal.observedAt, primary.signal.dedupeKey, releaseKey),
    isStateMachineWakeTriggerKey: triggerKey => triggerKey.startsWith(wiring.stateMachineWakeTriggerKeyPrefix),
    phaseOf: wiring.phaseOf,
    interpretationKindOf: (group, moduleId) =>
      interpretationKindForGroup(group, { moduleId }, {
        newsModuleId: wiring.interpretation.newsModuleId,
        newsGroupTypes: wiring.interpretation.newsGroupTypes,
        hasTriggerSnapshot: eventGroupId => deps.repository.listSnapshots(eventGroupId).some(snapshot => snapshot.trigger !== undefined)
      }),
    itemIdOfStoryKey: wiring.itemIdOfStoryKey,
    reviewWindowMs: configuredEventGroupPolicy().reviewWindowMs,
    signalRevisionPolicy,
    signalRunRetryPolicy,
    signalWakeCooldownPolicy,
    isShapeMismatchLedgerError: wiring.isShapeMismatchLedgerError,
    isRewriteRefusedLedgerError: wiring.isRewriteRefusedLedgerError,
    freezeJob: Object.freeze({
      handlerId: analysisRunJobIds(wiring.productId).freezeSnapshot,
      definitionIdPrefix: wiring.freezeDefinitionIdPrefix,
      title: wiring.freezeTitle
    })
  })
}

export type { PlatformSignalAnalysisRequest, SignalAnalysisService }
