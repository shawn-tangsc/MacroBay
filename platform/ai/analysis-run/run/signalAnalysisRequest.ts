import type { JobRuntime } from '@platform/jobs'

import type { AnalysisKind } from '../contracts/analysisKinds'
import type { AnalysisPhase, AnalysisRun } from '../contracts/analysisRun'
import type { EventGroup } from '../contracts/analysisOutput'
import { REPEATED_FAILURE_BACKOFF_REASON, repeatedFailureBackoffOf } from './repeatedFailureBackoff'
import { decideSignalRevision, type SignalRevisionPolicy } from './signalRevision'
import { isRetryableRun, type SignalRunRetryPolicy } from './signalRunRetry'
import { decideSignalWake, type SignalWakeCooldownPolicy } from './signalWakeCooldown'
import { signalTriggerRetryPolicy } from '../freeze/reasonCodes'
import { signalLedgerBackoffSuffix, signalLedgerCooldownSuffix } from './signalLedgerKeys'

/** 平台识别一条模块信号所需的最小结构；领域模块类型由调用方扩展。 */
export type SignalAnalysisSignal = Readonly<{
  moduleId: string
  ruleId: string
  severity: string
  observedAt: string
  values: Readonly<Record<string, number>>
  dedupeKey: string
  readiness: string
  triggerOwner: string
}>

export type SignalAnalysisEntryLike = Readonly<{ signal: SignalAnalysisSignal }>

/**
 * One batch of signals for one module group.
 *
 * 平台只认信号形状与批次结构；产品/能力的领域类型由泛型参数传入。
 */
export type SignalAnalysisRequest<
  TEntry = SignalAnalysisEntryLike,
  TGroupType extends string = string
> = Readonly<{
  signals: readonly TEntry[]
  groupType: TGroupType
  eventKey?: string
  retryRefusedReasons?: readonly string[]
}>

export type SignalAnalysisOutcome =
  | Readonly<{ state: 'queued'; groupId: string; attemptLedgerId: string; jobRunId: string }>
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'in-flight'; groupId: string }>
  | Readonly<{ state: 'duplicate'; groupId: string; attemptLedgerId: string }>

export type SignalAnalysisService<
  TEntry = SignalAnalysisEntryLike,
  TGroupType extends string = string
> = (request: SignalAnalysisRequest<TEntry, TGroupType>) => Promise<SignalAnalysisOutcome>

export type SignalAnalysisPolicy = Readonly<{
  version: string
  mergeKeyPrefix: string
  freezeUnavailableReasonCode: string
  batchOversizedReasonCode: string
  queuedReasonCodes: Readonly<{ medium: string; high: string }>
  queuedRuleReasonCodes: readonly Readonly<{ moduleId: string; ruleIdPrefix: string; code: string }>[]
}>

export type SignalAnalysisLedgerRow = Readonly<{
  id: string
  eventGroupId: string
  triggerKey: string
  changeHash: string
  decision: string
  reasonCode: string
  snapshotHash: string | null
  analysisRunId: string | null
  createdAt: string
}>

export type SignalAnalysisTriggerClaim = Readonly<{
  id: string
  created: boolean
  previous?: Readonly<{
    decision?: string
    reasonCode?: string
    analysisRunId?: string | null
    values?: Readonly<Record<string, number>>
    severity?: string
  }> | null
}>

/**
 * 信号分析落账与入队所需的仓储端口（§4.1.4 注入端口）。
 *
 * 真仓储仍归产品；平台机制只依赖这些方法，不认识 SQLite、表名或能力模块闭集。
 */
export type SignalAnalysisRepositoryPort<TGroupType extends string = string> = Readonly<{
  listRuns: () => readonly AnalysisRun[]
  findEventGroupByMergeKey: (mergeKey: string) => EventGroup<TGroupType> | undefined
  appendEventGroup: (group: EventGroup<TGroupType>) => void
  appendTriggerLedger: (row: Readonly<{
    id: string
    eventGroupId: string
    triggerKey: string
    changeHash: string
    decision: string
    reasonCode: string
    snapshotHash: string | null
    analysisRunId: string | null
    createdAt: string
  }>) => unknown
  listTriggerLedger?: (eventGroupId: string) => readonly SignalAnalysisLedgerRow[]
  appendSignalTrigger: (row: Readonly<{
    id: string
    eventGroupId: string
    triggerKey: string
    changeHash: string
    reasonCode: string
    evidence: unknown
    createdAt: string
  }>) => SignalAnalysisTriggerClaim
  getRun: (id: string) => AnalysisRun | undefined
  rewriteSignalTrigger: (
    id: string,
    patch: Readonly<{ decision: string; reasonCode: string; evidence: unknown; deliveredAt: string }>,
    retryableReasons: readonly string[]
  ) => void
  updateTriggerLedgerDecision: (id: string, decision: string, reasonCode: string) => void
}>

export type SignalAnalysisFreezeJob = Readonly<{
  handlerId: string
  definitionIdPrefix: string
  title: string
}>

export type SignalAnalysisRequestDeps<
  TEntry extends SignalAnalysisEntryLike,
  TGroupType extends string
> = Readonly<{
  repository: SignalAnalysisRepositoryPort<TGroupType>
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition' | 'listRuns'>
  now: () => string
  idFactory: () => string
  isEnabled: () => Promise<boolean>
  policy: SignalAnalysisPolicy
  triggerKeyOf: (signal: SignalAnalysisSignal) => string | undefined
  queuedEvidenceOf: (signals: readonly TEntry[]) => unknown
  mergeKeyOf: (primary: TEntry, groupType: TGroupType, releaseKey?: string) => string
  isStateMachineWakeTriggerKey: (triggerKey: string) => boolean
  phaseOf: (triggerKey: string) => AnalysisPhase
  interpretationKindOf: (group: Pick<EventGroup<TGroupType>, 'id' | 'groupType'>, moduleId: string) => AnalysisKind
  itemIdOfStoryKey?: (dedupeKey: string) => string | undefined
  reviewWindowMs: number
  signalRevisionPolicy: SignalRevisionPolicy
  signalRunRetryPolicy: SignalRunRetryPolicy
  signalWakeCooldownPolicy: SignalWakeCooldownPolicy
  isShapeMismatchLedgerError: (error: unknown) => boolean
  isRewriteRefusedLedgerError: (error: unknown) => boolean
  freezeJob: SignalAnalysisFreezeJob
}>

export function queuedReasonCodeOf(
  signal: Readonly<Pick<SignalAnalysisSignal, 'moduleId' | 'ruleId' | 'severity'>>,
  policy: SignalAnalysisPolicy
): string {
  const byRule = policy.queuedRuleReasonCodes.find(entry =>
    entry.moduleId === signal.moduleId && signal.ruleId.startsWith(entry.ruleIdPrefix))
  if (byRule !== undefined) return byRule.code
  if (signal.severity === 'low') throw new Error('analysis-invalid-request')
  if (signal.severity !== 'medium' && signal.severity !== 'high') throw new Error('analysis-invalid-request')
  return policy.queuedReasonCodes[signal.severity]
}

/**
 * 最后一跳的接收端：把一条模块信号变成一次可排队的分析（平台机制）。
 *
 * 领域策略（原因码、组键、线判定、相位、退避/修订/补跑/唤起窗策略、存储与冻结作业绑定）
 * 全部由调用方注入；平台不 import 能力或产品。
 */
export function createSignalAnalysisRequest<
  TEntry extends SignalAnalysisEntryLike = SignalAnalysisEntryLike,
  TGroupType extends string = string
>(
  deps: SignalAnalysisRequestDeps<TEntry, TGroupType>
): SignalAnalysisService<TEntry, TGroupType> {
  return async (request) => {
    assertSignalRequest(request, deps.triggerKeyOf)
    if (!await deps.isEnabled()) return { state: 'disabled' }
    const primary = primarySignal(request.signals)
    const group = findOrCreateGroup(primary, request.groupType, request.eventKey)
    const triggerKey = requestTriggerKey(primary.signal, deps.triggerKeyOf)
    const activeFreeze = deps.jobRuntime.listRuns({
      handlerId: deps.freezeJob.handlerId,
      statuses: ['queued', 'running'],
      payload: { eventGroupId: group.id },
      limit: 1
    })
    const inFlightRun = deps.repository.listRuns().some(run =>
      run.eventGroupId === group.id && (run.status === 'queued' || run.status === 'running'))
    if (activeFreeze.length > 0 || inFlightRun) return { state: 'in-flight', groupId: group.id }

    const triggeredItemId = primary.signal.moduleId === 'news-sentiment'
      ? deps.itemIdOfStoryKey?.(primary.signal.dedupeKey)
      : undefined
    const backoff = repeatedFailureBackoffOf(deps.repository.listRuns(), {
      triggerKey, eventGroupId: group.id, now: deps.now(), storyKey: primary.signal.dedupeKey
    })
    if (backoff.state === 'backoff') {
      const backoffId = `mi-ledger-${deps.idFactory()}`
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_SIGNAL_BACKOFF', triggerKey, eventGroupId: group.id,
        storyKey: primary.signal.dedupeKey, consecutiveFailures: backoff.consecutiveFailures,
        cooldownUntil: backoff.cooldownUntil
      }))
      deps.repository.appendTriggerLedger({
        id: backoffId, eventGroupId: group.id, triggerKey,
        changeHash: `${primary.signal.dedupeKey}${signalLedgerBackoffSuffix}`, decision: 'skipped',
        reasonCode: REPEATED_FAILURE_BACKOFF_REASON, snapshotHash: null, analysisRunId: null, createdAt: deps.now()
      })
      return { state: 'duplicate', groupId: group.id, attemptLedgerId: backoffId }
    }

    const ledgerRows = deps.repository.listTriggerLedger?.(group.id) ?? []
    const sameTriggerAlreadyLedgered = ledgerRows.some(row => row.changeHash === primary.signal.dedupeKey)
    if (!sameTriggerAlreadyLedgered && !deps.isStateMachineWakeTriggerKey(triggerKey) && !isStateChangedSignal(primary.signal)) {
      const decided = decideSignalWake({
        triggerKey,
        now: deps.now(),
        rows: ledgerRows.map(row => ({ triggerKey: row.triggerKey, decision: row.decision, createdAt: row.createdAt }))
      }, deps.signalWakeCooldownPolicy)
      if (!decided.wake) {
        const cooledId = `mi-ledger-${deps.idFactory()}`
        deps.repository.appendTriggerLedger({
          id: cooledId, eventGroupId: group.id, triggerKey,
          changeHash: `${primary.signal.dedupeKey}${signalLedgerCooldownSuffix}`, decision: 'skipped',
          reasonCode: decided.reasonCode, snapshotHash: null, analysisRunId: null, createdAt: deps.now()
        })
        return { state: 'duplicate', groupId: group.id, attemptLedgerId: cooledId }
      }
    }

    const evidence = deps.queuedEvidenceOf(request.signals)
    const reasonCode = queuedReasonCodeOf(primary.signal, deps.policy)
    let claimed: SignalAnalysisTriggerClaim
    try {
      claimed = deps.repository.appendSignalTrigger({
        id: `mi-ledger-${deps.idFactory()}`,
        eventGroupId: group.id,
        triggerKey,
        changeHash: primary.signal.dedupeKey,
        reasonCode,
        evidence,
        createdAt: deps.now()
      })
    } catch (error) {
      if (deps.isShapeMismatchLedgerError(error)) {
        deps.repository.appendTriggerLedger({
          id: `mi-ledger-${deps.idFactory()}`,
          eventGroupId: group.id,
          triggerKey,
          changeHash: `${primary.signal.dedupeKey}#batch-refused`,
          decision: 'skipped',
          reasonCode: deps.policy.batchOversizedReasonCode,
          snapshotHash: null,
          analysisRunId: null,
          createdAt: deps.now()
        })
      }
      throw error
    }
    if (!claimed.created) {
      const previousReason = String(claimed.previous?.reasonCode)
      const retryable = claimed.previous?.decision === signalTriggerRetryPolicy.decision &&
        ((signalTriggerRetryPolicy.reasonCodes as readonly string[]).includes(previousReason) ||
          (request.retryRefusedReasons ?? []).includes(previousReason))
      if (!retryable) {
        const previousRunId = claimed.previous?.analysisRunId
        const previousRun = previousRunId === null || previousRunId === undefined
          ? undefined
          : deps.repository.getRun(previousRunId)
        if (isRetryableRun(previousRun, deps.signalRunRetryPolicy)) {
          const retried = deps.repository.appendSignalTrigger({
            id: `mi-ledger-${deps.idFactory()}`,
            eventGroupId: group.id,
            triggerKey,
            changeHash: `${primary.signal.dedupeKey}${deps.signalRunRetryPolicy.retryKeySuffix}`,
            reasonCode,
            evidence,
            createdAt: deps.now()
          })
          if (!retried.created) return { state: 'duplicate', groupId: group.id, attemptLedgerId: retried.id }
          claimed = retried
        } else {
          const revision = decideSignalRevision({
            previousValues: claimed.previous?.values,
            currentValues: primary.signal.values
          }, deps.signalRevisionPolicy)
          const severityUpgraded = isSeverityUpgrade(claimed.previous?.severity, primary.signal.severity)
          const stateFlag = primary.signal.values.stateChanged
          const stateChanged = stateFlag === 1 ? true : stateFlag === 0 ? false : undefined
          // 显式声明过 stateChanged 的档（永续）：同桶修订只有 severity 升级才重跑；
          // stateChanged 只旁路 1 小时冷却，不再让同桶 5 分钟重推，桶内 0/1 抖动也不产生新 run。
          // 未声明的旧档（news/capital 等）保持原来的数值修订判据。
          const revisionAllowed = severityUpgraded || (stateChanged === undefined && revision.revision)
          if (!revisionAllowed) {
            if (revision.revision) {
              console.log(JSON.stringify({
                marker: 'MI_ANALYSIS_SIGNAL_REVISION_SKIPPED',
                groupId: group.id,
                triggerKey,
                dedupeKey: primary.signal.dedupeKey,
                previousSeverity: claimed.previous?.severity ?? null,
                currentSeverity: primary.signal.severity,
                stateChanged: stateChanged ?? null,
                severityUpgraded,
                previousValues: claimed.previous?.values ?? null,
                currentValues: primary.signal.values
              }))
            }
            return { state: 'duplicate', groupId: group.id, attemptLedgerId: claimed.id }
          }
          const revised = deps.repository.appendSignalTrigger({
            id: `mi-ledger-${deps.idFactory()}`,
            eventGroupId: group.id,
            triggerKey,
            changeHash: `${primary.signal.dedupeKey}:rev${deps.signalRevisionPolicy.maximumRevisionsPerDay}`,
            reasonCode,
            evidence,
            createdAt: deps.now()
          })
          if (!revised.created) return { state: 'duplicate', groupId: group.id, attemptLedgerId: revised.id }
          claimed = revised
        }
      } else {
        try {
          deps.repository.rewriteSignalTrigger(claimed.id, { decision: 'queued', reasonCode, evidence, deliveredAt: deps.now() },
            [...signalTriggerRetryPolicy.reasonCodes, ...(request.retryRefusedReasons ?? [])])
        } catch (error) {
          if (!deps.isRewriteRefusedLedgerError(error)) throw error
          return { state: 'duplicate', groupId: group.id, attemptLedgerId: claimed.id }
        }
      }
    }
    const attemptLedgerId = claimed.id
    try {
      const job = await deps.jobRuntime.enqueueDefinition({
        id: `${deps.freezeJob.definitionIdPrefix}${group.id}`,
        owner: 'platform',
        handlerId: deps.freezeJob.handlerId,
        title: deps.freezeJob.title,
        trigger: { kind: 'manual' },
        payload: {
          analysisKind: deps.interpretationKindOf(group, primary.signal.moduleId),
          moduleId: primary.signal.moduleId,
          ...(triggeredItemId === undefined ? {} : { triggeredItemId }),
          ...(request.eventKey === undefined ? {} : { triggeredEventKey: request.eventKey }),
          eventGroupId: group.id,
          triggerKey,
          analysisPhase: deps.phaseOf(triggerKey),
          asOf: deps.now(),
          attemptLedgerId
        }
      })
      return { state: 'queued', groupId: group.id, attemptLedgerId, jobRunId: job.id }
    } catch (error) {
      deps.repository.updateTriggerLedgerDecision(attemptLedgerId, 'skipped', deps.policy.freezeUnavailableReasonCode)
      throw error
    }
  }

  function findOrCreateGroup(primary: TEntry, groupType: TGroupType, releaseKey?: string): EventGroup<TGroupType> {
    const mergeKey = deps.mergeKeyOf(primary, groupType, releaseKey)
    const existing = deps.repository.findEventGroupByMergeKey(mergeKey)
    if (existing) return existing
    const createdAt = deps.now()
    const group: EventGroup<TGroupType> = {
      id: `mi-eg-${deps.idFactory()}`,
      schemaVersion: 1,
      status: 'open',
      groupType,
      mergeKey,
      firstObservedAt: primary.signal.observedAt,
      lastObservedAt: primary.signal.observedAt,
      reviewDeadlineAt: new Date(Date.parse(primary.signal.observedAt) + deps.reviewWindowMs).toISOString(),
      eventRefs: [],
      triggerCount: 0,
      reviewCount: 0,
      currentSummaryId: null,
      supersededByGroupId: null,
      revision: 1,
      createdAt,
      updatedAt: createdAt
    }
    deps.repository.appendEventGroup(group)
    return group
  }
}

function assertSignalRequest<TEntry extends SignalAnalysisEntryLike, TGroupType extends string>(
  request: SignalAnalysisRequest<TEntry, TGroupType>,
  triggerKeyOf: (signal: SignalAnalysisSignal) => string | undefined
): void {
  if (request.signals.length === 0) throw new Error('analysis-invalid-request')
  const moduleId = request.signals[0]!.signal.moduleId
  for (const entry of request.signals) {
    if (entry.signal.moduleId !== moduleId) throw new Error('analysis-invalid-request')
    requestTriggerKey(entry.signal, triggerKeyOf)
    if (entry.signal.severity !== 'medium' && entry.signal.severity !== 'high') throw new Error('analysis-invalid-request')
    if (!Number.isFinite(Date.parse(entry.signal.observedAt))) throw new Error('analysis-invalid-request')
    if (entry.signal.readiness !== 'available') throw new Error('analysis-invalid-request')
    if (entry.signal.triggerOwner !== 'module-signal') throw new Error('analysis-invalid-request')
  }
}

const SEVERITY_RANK: Readonly<Record<string, number>> = Object.freeze({ low: 0, medium: 1, high: 2 })

/** 永续持仓/资金费率 producer 的持续状态变化标记：values.stateChanged === 1。其它模块没有这个键。 */
function isStateChangedSignal(signal: SignalAnalysisSignal): boolean {
  return signal.values.stateChanged === 1
}

/** severity 只允许升级（medium → high）放行修订；降级、同级、旧行缺 severity 都不算。 */
function isSeverityUpgrade(previous: string | undefined, current: string): boolean {
  const before = previous === undefined ? undefined : SEVERITY_RANK[previous]
  const after = SEVERITY_RANK[current]
  return before !== undefined && after !== undefined && after > before
}

function primarySignal<TEntry extends SignalAnalysisEntryLike>(signals: readonly TEntry[]): TEntry {
  return [...signals].sort((left, right) =>
    severityOrder(left.signal.severity) - severityOrder(right.signal.severity) ||
    left.signal.observedAt.localeCompare(right.signal.observedAt))[0]!
}

function severityOrder(severity: string): number {
  return severity === 'high' ? 0 : severity === 'medium' ? 1 : 2
}

function requestTriggerKey(
  signal: SignalAnalysisSignal,
  triggerKeyOf: (signal: SignalAnalysisSignal) => string | undefined
): string {
  const key = triggerKeyOf(signal)
  if (!key) throw new Error('analysis-invalid-request')
  return key
}
