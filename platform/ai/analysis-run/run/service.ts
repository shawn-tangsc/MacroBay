import type { EventGroup } from '../contracts/analysisOutput'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisKind } from '../contracts/analysisKinds'
import type { AnalysisRun } from '../contracts/analysisRun'
import { buildAnalysisIdempotencyKey } from '../freeze/hash'
import { ANALYSIS_RUN_INTERRUPTED, isStalledAnalysisRun } from './staleness'

export type AnalysisRunServicePolicy = Readonly<{
  version: string
  triggerLedgerIdPrefix: string
  restartInitialWindowMs: number
}>

export type AnalysisRunLineVersions = Readonly<{
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1 | 2 | 3
}>

export type AnalysisRunServiceConfig = Readonly<{
  policy: AnalysisRunServicePolicy
  lineFor: (analysisKind: AnalysisKind) => AnalysisRunLineVersions
  /**
   * 作者池分派钩子（可选，配置方注入）：在 enqueue 临界区按当前 run 负载选一位作者。
   * 返回 `string`＝绑定这位 agentId；`null`＝这条 run 归作者池管但没有可派作者（落 null →
   * 引擎按作者未登记具名失败，不回落旧作者）；`undefined`＝不归作者池（其它触发/模块走旧映射）。
   * 重试不调它：直接继承 `retryOfRunId` 指向原 run 的绑定。
   */
  assignAuthorForRun?: (input: AnalysisAuthorAssignInput) => string | null | undefined
}>

type Repository<TRun extends AnalysisRun = AnalysisRun> = {
  enqueueRun: (run: TRun) => { created: boolean; run: TRun }
  getRun?: (id: string) => TRun | undefined
  updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
  listRuns?: () => readonly TRun[]
  listEventGroups?: () => readonly EventGroup[]
  listSnapshots?: (eventGroupId: string) => readonly EvidenceSnapshot[]
  appendTriggerLedger?: (value: { id: string; eventGroupId: string; triggerKey: string; changeHash: string; decision: string; reasonCode: string; snapshotHash: string | null; analysisRunId: string | null; createdAt: string }) => string
}

/** enqueue 时交给作者池分派钩子的输入（`runs` 是当前已知的全部 run，用于算每作者在跑/排队负载）。 */
export type AnalysisAuthorAssignInput = Readonly<{
  analysisKind: AnalysisKind
  moduleId?: string | null
  triggerKey: string
  eventGroupId: string
  retryOfRunId?: string | null
  runs: readonly AnalysisRun[]
}>

export type AnalysisRunDispatch = Readonly<{ analysisRunId: string; eventGroupId: string }>

export type AnalysisRunRecovery = Readonly<{
  failed: readonly string[]
  stale: readonly string[]
  dispatch: readonly AnalysisRunDispatch[]
}>

export type AnalysisRunModelRef = Readonly<{ providerId: string; modelId: string }>

export type AnalysisRunEnqueueInput = Readonly<{
  analysisKind: AnalysisKind
  moduleId?: string | null
  triggerEventKey?: string | null
  eventGroupId: string
  snapshotId: string
  snapshotHash: string
  analysisPhase: AnalysisRun['analysisPhase']
  triggerKey: string
  retryOfRunId?: string | null
  attempt?: number
  model?: AnalysisRunModelRef | null
  validationMode?: AnalysisRun['validationMode']
}>

export type AnalysisRunService<TRun extends AnalysisRun = AnalysisRun> = Readonly<{
  enqueue: (input: AnalysisRunEnqueueInput) => { created: boolean; run: TRun }
  recover: (input?: Readonly<{ model?: AnalysisRunModelRef | null }>) => AnalysisRunRecovery
  sweepStalled: () => readonly string[]
  recordDecision: (input: Readonly<{
    eventGroupId: string
    triggerKey: string
    changeHash: string
    decision: 'queued' | 'skipped'
    reasonCode: string
    snapshotHash?: string | null
    analysisRunId?: string | null
  }>) => string | undefined
}>

export function createAnalysisRunService<TRun extends AnalysisRun = AnalysisRun>(
  deps: Readonly<{ repository: Repository<TRun>; now: () => string; idFactory: () => string }>,
  config: AnalysisRunServiceConfig
): AnalysisRunService<TRun> {
  const { policy, lineFor } = config
  const recordDecision = (input: Readonly<{
    eventGroupId: string
    triggerKey: string
    changeHash: string
    decision: 'queued' | 'skipped'
    reasonCode: string
    snapshotHash?: string | null
    analysisRunId?: string | null
  }>): string | undefined => {
    return deps.repository.appendTriggerLedger?.({
      id: `${policy.triggerLedgerIdPrefix}${deps.idFactory()}`,
      eventGroupId: input.eventGroupId,
      triggerKey: input.triggerKey,
      changeHash: input.changeHash,
      decision: input.decision,
      reasonCode: input.reasonCode,
      snapshotHash: input.snapshotHash ?? null,
      analysisRunId: input.analysisRunId ?? null,
      createdAt: deps.now()
    })
  }
  const enqueue = (input: AnalysisRunEnqueueInput) => {
    const queuedAt = deps.now()
    const line = lineFor(input.analysisKind)
    // 作者池分派：在入队这一步（先于写库）选定并随 run 一起落库；重试继承原 run 的绑定，
    // 失败/超时/多问/恢复都固定同一作者。钩子没配 / 不归池 → 不写绑定（旧映射照旧）。
    const assignedAuthorAgentId = (() => {
      const assign = config.assignAuthorForRun
      if (assign === undefined) return undefined
      if (input.retryOfRunId !== undefined && input.retryOfRunId !== null) {
        const original = deps.repository.getRun?.(input.retryOfRunId)
          ?? (deps.repository.listRuns?.() ?? []).find((candidate) => candidate.id === input.retryOfRunId)
        // 原 run 有绑定（含 null）就照抄；原 run 字段缺席（旧行）→ 不绑定，走旧映射。
        return original?.assignedAuthorAgentId === undefined ? undefined : original.assignedAuthorAgentId
      }
      return assign({
        analysisKind: input.analysisKind,
        moduleId: input.moduleId ?? null,
        triggerKey: input.triggerKey,
        eventGroupId: input.eventGroupId,
        retryOfRunId: input.retryOfRunId ?? null,
        runs: deps.repository.listRuns?.() ?? []
      })
    })()
    const run = {
      id: deps.idFactory(), schemaVersion: 1, analysisKind: input.analysisKind,
      moduleId: input.moduleId ?? null,
      triggerEventKey: input.triggerEventKey ?? null,
      eventGroupId: input.eventGroupId, snapshotId: input.snapshotId,
      snapshotHash: input.snapshotHash, analysisPhase: input.analysisPhase, triggerKey: input.triggerKey,
      idempotencyKey: buildAnalysisIdempotencyKey(input), status: 'queued', attempt: input.attempt ?? 1, retryOfRunId: input.retryOfRunId ?? null,
      modelProviderId: input.model?.providerId ?? null, modelId: input.model?.modelId ?? null, policyVersion: policy.version,
      promptVersion: line.promptVersion, skillVersion: line.skillVersion, outputSchemaVersion: line.outputSchemaVersion,
      jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: input.validationMode ?? null, queuedAt, startedAt: null, completedAt: null
      , ...(assignedAuthorAgentId === undefined ? {} : { assignedAuthorAgentId })
    } as TRun
    return deps.repository.enqueueRun(run)
  }
  const recover = (input: Readonly<{ model?: AnalysisRunModelRef | null }> = {}): AnalysisRunRecovery => {
    const failed: string[] = []
    const stale: string[] = []
    const dispatch: AnalysisRunDispatch[] = []
    const runs = deps.repository.listRuns?.() ?? []
    for (const run of runs) {
      if (run.status !== 'running') continue
      if (deps.repository.updateRunStatus({ id: run.id, status: 'failed', failureCode: ANALYSIS_RUN_INTERRUPTED, failureDetailCode: 'runtime-stopped', completedAt: deps.now() })) failed.push(run.id)
    }
    const groups = deps.repository.listEventGroups?.() ?? []
    for (const group of groups) {
      const snapshots = [...(deps.repository.listSnapshots?.(group.id) ?? [])]
      const latest = snapshots.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)).at(0)
      if (!latest) continue
      const groupRuns = runs.filter(run => run.eventGroupId === group.id)
      for (const run of groupRuns) {
        if (run.status !== 'queued' && run.status !== 'running') continue
        if (run.snapshotId !== latest.id || run.snapshotHash !== latest.snapshotHash) {
          deps.repository.updateRunStatus({ id: run.id, status: 'stale', failureCode: 'restart-expired', failureDetailCode: 'restart-expired', completedAt: deps.now() })
          recordDecision({ eventGroupId: group.id, triggerKey: run.triggerKey, changeHash: run.snapshotHash, decision: 'skipped', reasonCode: 'restart-expired', snapshotHash: latest.snapshotHash, analysisRunId: run.id })
          stale.push(run.id)
        }
      }
      const activeRuns = groupRuns.filter(run => (run.status === 'queued' || run.status === 'running') && run.snapshotId === latest.id && run.snapshotHash === latest.snapshotHash)
      const initialAge = Date.parse(deps.now()) - Date.parse(latest.createdAt)
      const withinRestartWindow = Number.isFinite(initialAge) && initialAge <= policy.restartInitialWindowMs
      for (const run of activeRuns) {
        if (withinRestartWindow) {
          dispatch.push({ analysisRunId: run.id, eventGroupId: group.id })
          continue
        }
        if (!deps.repository.updateRunStatus({ id: run.id, status: 'stale', failureCode: 'restart-expired', failureDetailCode: 'restart-expired', completedAt: deps.now() })) continue
        recordDecision({ eventGroupId: group.id, triggerKey: run.triggerKey, changeHash: run.snapshotHash, decision: 'skipped', reasonCode: 'restart-expired', snapshotHash: latest.snapshotHash, analysisRunId: run.id })
        stale.push(run.id)
      }
    }
    return { failed, stale, dispatch }
  }
  const sweepStalled = (): readonly string[] => {
    const stalled: string[] = []
    for (const run of deps.repository.listRuns?.() ?? []) {
      if (!isStalledAnalysisRun(run, deps.now())) continue
      if (deps.repository.updateRunStatus({ id: run.id, status: 'failed', failureCode: ANALYSIS_RUN_INTERRUPTED, failureDetailCode: 'run-stalled', completedAt: deps.now() })) stalled.push(run.id)
    }
    return stalled
  }
  return { enqueue, recover, sweepStalled, recordDecision }
}
