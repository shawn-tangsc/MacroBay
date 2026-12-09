import type { DatabaseSync } from 'node:sqlite'

import { agentRoles } from '../../../contracts/agentRoles'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import {
  workLogPolicy,
  type WorkLogAiActionStatus,
  type WorkLogRuleTriggerStatus,
  type WorkLogStatus,
  type ZodiacActorKey
} from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from './workLogStore'

/**
 * 六个写点（设计 §5）共用的那一点推导：**谁、哪条链、第几行**。
 *
 * 这里只回答三个问题，别处不许各答一遍：
 * 1. **谁**（`actorKey`）：运行行的生肖由既有唯一映射推出来——`dshAnalysisRoleForTrigger`
 *    解出 `zodiacKey`，再经 `agentRoles` 对到 `agentId`。不新建「模块→生肖」第二张表；
 *    推不出来的运行不写日志（宁可少一行，也不拿别的生肖顶上去署名）。
 * 2. **哪条链**（`work_key`）：规则触发引起的运行与触发行共用 `trigger:<账本行 id>`（§2.2）；
 *    其余用 `run:<runId>`。账本行按 `analysis_run_id` 反查。
 * 3. **第几行**（`revision`）：同一条链已有的最大 `revision` + 1。写点自己推，不让调用方传——
 *    调用方手写 1/2/3 的那天，重跑与补记就会撞唯一键。
 *
 * 事务由调用方给：同一笔里的状态更新与日志行要么都成、要么都不成（§5）。写点自己不开事务，
 * 只认「现在这根连接是不是已经在事务里」。
 */
export type WorkLogWritePoints = Readonly<{
  /** W1：账本写下（或被改写）一个决策。`status` 直接抄账本 `decision`。 */
  triggerDecided: (input: Readonly<{
    ledgerRowId: string
    triggerKey: string
    decision: 'queued' | 'skipped' | 'recorded'
    reasonCode: string
    createdAt: string
    moduleId?: string | null
    analysisRunId?: string | null
  }>) => boolean
  /** W2：运行 `queued → running`。 */
  runRunning: (runId: string, startedAt: string) => boolean
  /** W3：运行落到终态（成功那条走 `runSucceeded`，这里收失败/取消/过期/输出不合法）。 */
  runFinished: (runId: string, status: 'failed', completedAt?: string, failureCode?: string, failureDetailCode?: string) => boolean
  /** W3：`commitSuccessfulAnalysis` 那一处。 */
  runSucceeded: (runId: string, completedAt: string) => boolean
  /** W3：请求被拒、根本没有运行行的那一处。 */
  refusalRecorded: (input: Readonly<{
    refusalId: string
    triggerKey: string
    occurredAt: string
    errorCode: string
    moduleId?: string | null
  }>) => boolean
  /** W6：启动时补记一条被打断的运行（`detail_ref_json.reconciled = true`）。 */
  runReconciled: (runId: string, recordedAt: string) => boolean
}>

type RunFacts = Readonly<{ id: string; triggerKey: string; moduleId: string | null; startedAt: string | null; queuedAt: string }>

/** 生肖键 → 契约里的 `agentId`；映射只认 `agentRoles` 一处。 */
export function workLogActorOfZodiacKey(zodiacKey: string | undefined): ZodiacActorKey | undefined {
  if (zodiacKey === undefined) return undefined
  const role = agentRoles.find((candidate) => candidate.zodiacKey === zodiacKey)
  if (role === undefined) return undefined
  const actorKey = role.agentId
  return actorKey.startsWith('zodiac-') ? actorKey as ZodiacActorKey : undefined
}

/** 一次运行归哪只生肖。解不出来就是解不出来，不回落。 */
export function workLogActorForTrigger(triggerKey: string, moduleId?: string | null): ZodiacActorKey | undefined {
  return workLogActorOfZodiacKey(dshAnalysisRoleForTrigger(triggerKey, moduleId)?.zodiacKey)
}

/** 这只登记过哪一种事件的标题键（每只每种事件一个，见 `workLogActors.ts`）。 */
function titleKeyOf(actorKey: ZodiacActorKey, eventKind: 'rule-trigger' | 'ai-action'): string | undefined {
  const suffix = eventKind === 'rule-trigger' ? '.ruleTrigger' : '.aiAction'
  return workLogActorOf(actorKey).titleKeys.find((key) => key.endsWith(suffix))
}

/** 启动对账写下的三种原因码：这几种结束是**补记**，不是当场发生。 */
const RECONCILED_DETAIL_CODES: readonly string[] = ['runtime-stopped', 'run-stalled', 'restart-expired']

export function createWorkLogWritePoints(input: Readonly<{ database: DatabaseSync; workLog: WorkLogStore }>): WorkLogWritePoints {
  const { database, workLog } = input

  function runFacts(runId: string): RunFacts | undefined {
    const row = database.prepare('select id,trigger_key,module_id,started_at,queued_at from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
    if (row === undefined) return undefined
    return {
      id: String(row.id),
      triggerKey: String(row.trigger_key),
      moduleId: row.module_id === null ? null : String(row.module_id),
      startedAt: row.started_at === null ? null : String(row.started_at),
      queuedAt: String(row.queued_at)
    }
  }

  /** 规则触发引起的运行与触发行共用 `trigger:<账本行 id>`（§2.2）。 */
  function workKeyFor(runId: string): string {
    const row = database.prepare('select id from mi_analysis_trigger_ledger where analysis_run_id=? order by created_at desc, id desc limit 1').get(runId) as Record<string, unknown> | undefined
    return row === undefined ? `run:${runId}` : `trigger:${String(row.id)}`
  }

  function nextRevision(workKey: string): number {
    const row = database.prepare(`select coalesce(max(revision), 0) as revision from ${workLogPolicy.table} where work_key=?`).get(workKey) as Record<string, unknown> | undefined
    return Number(row?.revision ?? 0) + 1
  }

  /** 同一条链上已经写过这个状态：不再追加（补记与重派都会走到这里）。 */
  function hasStatus(workKey: string, status: WorkLogStatus): boolean {
    return database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and status=? limit 1`).get(workKey, status) !== undefined
  }

  function baseOf(input: Readonly<{
    actorKey: ZodiacActorKey
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    moduleId?: string | null
  }>) {
    const titleKey = titleKeyOf(input.actorKey, 'ai-action')
    return { titleKey, base: { workKey: input.workKey, actorKey: input.actorKey, occurredAt: input.occurredAt, recordedAt: input.recordedAt, detailRef: input.detailRef, moduleId: input.moduleId ?? null, payload: {} } }
  }

  function appendAction(input: Readonly<{
    actorKey: ZodiacActorKey
    status: WorkLogAiActionStatus
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    moduleId?: string | null
  }>): boolean {
    const { titleKey, base } = baseOf(input)
    if (titleKey === undefined) return false
    workLog.appendWorkLog({
      ...base,
      revision: nextRevision(input.workKey),
      eventKind: 'ai-action',
      status: input.status,
      titleKey,
      triggerRuleId: null
    })
    return true
  }

  function appendRuleTrigger(input: Readonly<{
    actorKey: ZodiacActorKey
    status: WorkLogRuleTriggerStatus
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    triggerRuleId: string
    moduleId?: string | null
  }>): boolean {
    const suffix = '.ruleTrigger'
    const titleKey = workLogActorOf(input.actorKey).titleKeys.find((key) => key.endsWith(suffix))
    if (titleKey === undefined) return false
    workLog.appendWorkLog({
      workKey: input.workKey,
      revision: nextRevision(input.workKey),
      actorKey: input.actorKey,
      occurredAt: input.occurredAt,
      recordedAt: input.recordedAt,
      detailRef: input.detailRef,
      moduleId: input.moduleId ?? null,
      payload: {},
      eventKind: 'rule-trigger',
      status: input.status,
      titleKey,
      triggerRuleId: input.triggerRuleId
    })
    return true
  }

  function triggerDecided(value: Parameters<WorkLogWritePoints['triggerDecided']>[0]): boolean {
    const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
    if (actorKey === undefined) return false
    const workKey = `trigger:${value.ledgerRowId}`
    // 账本行会被改写（queued → skipped）：同一个结论重复写不追加，换了结论才追加一行。
    if (hasStatus(workKey, value.decision)) return false
    return appendRuleTrigger({
      actorKey,
      status: value.decision,
      workKey,
      occurredAt: value.createdAt,
      recordedAt: value.createdAt,
      detailRef: { ledgerId: value.ledgerRowId, reasonCode: value.reasonCode, ...(value.analysisRunId ? { runId: value.analysisRunId } : {}) },
      triggerRuleId: value.triggerKey,
      moduleId: value.moduleId ?? null
    })
  }

  function runEvent(runId: string, event: Readonly<{ status: 'running' | 'succeeded' | 'failed'; occurredAt: string; recordedAt: string; extra?: Readonly<Record<string, unknown>> }>): boolean {
    const run = runFacts(runId)
    if (run === undefined) return false
    const actorKey = workLogActorForTrigger(run.triggerKey, run.moduleId)
    if (actorKey === undefined) return false
    const workKey = workKeyFor(runId)
    if (hasStatus(workKey, event.status)) return false
    return appendAction({
      actorKey,
      status: event.status,
      workKey,
      occurredAt: event.occurredAt,
      recordedAt: event.recordedAt,
      detailRef: { runId, ...(event.extra ?? {}) },
      moduleId: run.moduleId
    })
  }

  return Object.freeze({
    triggerDecided,
    runRunning: (runId, startedAt) => runEvent(runId, { status: 'running', occurredAt: startedAt, recordedAt: startedAt }),
    runFinished: (runId, status, completedAt, failureCode, failureDetailCode) => {
      const run = runFacts(runId)
      if (run === undefined) return false
      // 启动对账的三条原因码 = 一次被补记的结束（§5 W6）：occurred_at 用运行开始那一刻，
      // recorded_at 用现在，detail_ref.reconciled 说清「这条是补的」。
      const reconciled = failureDetailCode !== undefined && RECONCILED_DETAIL_CODES.includes(failureDetailCode)
      const endedAt = completedAt ?? run.startedAt ?? run.queuedAt
      return runEvent(runId, {
        status,
        occurredAt: reconciled ? run.startedAt ?? run.queuedAt : endedAt,
        recordedAt: endedAt,
        extra: {
          ...(failureCode === undefined ? {} : { failureCode }),
          ...(reconciled ? { reconciled: true } : {})
        }
      })
    },
    runSucceeded: (runId, completedAt) => runEvent(runId, { status: 'succeeded', occurredAt: completedAt, recordedAt: completedAt }),
    refusalRecorded: (value) => {
      const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
      if (actorKey === undefined) return false
      const workKey = `refused:${value.refusalId}`
      return appendAction({
        actorKey,
        status: 'refused',
        workKey,
        occurredAt: value.occurredAt,
        recordedAt: value.occurredAt,
        detailRef: { refusalId: value.refusalId, failureCode: value.errorCode },
        moduleId: value.moduleId ?? null
      })
    },
    runReconciled: (runId, recordedAt) => {
      const run = runFacts(runId)
      if (run === undefined) return false
      // 补记的 occurrence 是运行**开始**那一刻，recorded_at 才是现在（§5 W6）。
      const occurredAt = run.startedAt ?? run.queuedAt
      return runEvent(runId, {
        status: 'failed',
        occurredAt,
        recordedAt,
        extra: { reconciled: true, failureCode: 'analysis-run-interrupted' }
      })
    }
  })
}

/**
 * 写点自己不带事务、也不许各写一套 begin/commit：这根连接已经在事务里就直接用，
 * 不在就自己开一笔——**状态更新与日志行同生共死**。
 */
export function withWorkLogTransaction<T>(database: DatabaseSync, run: () => T): T {
  if (database.isTransaction) return run()
  database.exec('begin immediate')
  try {
    const result = run()
    database.exec('commit')
    return result
  } catch (error) {
    try { database.exec('rollback') } catch { /* 保留原始失败 */ }
    throw error
  }
}
