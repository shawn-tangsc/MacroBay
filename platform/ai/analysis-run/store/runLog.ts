/**
 * 分析运行的殿行收口（A3b）：原来写在 `marketAnalysisRepository` 里的那段「开始/终态怎么写」
 * 抽出来独立成文件（仓库已贴着文件体积门禁）。
 *
 * 写法：有活句柄（编排器在 claimRun 事务里开的 `beginAgentTask`）就由句柄收口（同步写、不开事务，
 * 跟着调用方事务走）；没有句柄（直接调仓库、启动对账等路径）就用公共 API `appendNextVersion` 写一行。
 * 内容（标题/对象/payload/链身份）仍由 `runLogRowFor` 给，旧的「同状态不重复追加」判据保留。
 */
import type { DatabaseSync } from 'node:sqlite'

import { appendNextVersion as appendNextRecord } from '@platform/agent-hall/runtime/records'

import { takeAnalysisRunTaskHandle } from '@platform/ai/analysis-run/run/taskHandles'
import { RECONCILED_RUN_DETAIL_CODES, WORK_LOG_ANALYSIS_SUMMARY_KEY } from '@platform/agent-hall/contracts/workLog'
import { analysisRunOutcomeOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

/** S5 §9.5：成功行 payload 里带上整份 `AnalysisSummary`（键在通用契约里登记，不另起一套）。 */
export function conclusionPayloadOf(summary: unknown): Readonly<Record<string, unknown>> {
  return Object.freeze({ [WORK_LOG_ANALYSIS_SUMMARY_KEY]: summary })
}

/** 殿行内容由产品的写点解析后注入：平台只认结构，不 import 产品写点。 */
export type AnalysisRunLogRow = Readonly<{
  actorKey: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId: string | null
  detailRef: Readonly<Record<string, unknown>>
  startedAt: string | null
  queuedAt: string
  alreadyHasStatus: boolean
}>

export type AnalysisRunLogRowSource = Readonly<{
  runLogRowFor: (
    runId: string,
    status: 'running' | 'succeeded' | 'failed' | 'abandoned',
    summary?: Readonly<Record<string, unknown>>
  ) => AnalysisRunLogRow | undefined
}>

export type RunLogRecorder = Readonly<{
  started: (runId: string, startedAt: string) => void
  /** `payloadExtra` 与写点内容合并写入终态行（S5 §9.5：结论正文随成功行一起落）。 */
  succeeded: (runId: string, completedAt: string, payloadExtra?: Readonly<Record<string, unknown>>) => void
  finished: (runId: string, status: 'failed' | 'abandoned' | 'skipped', completedAt?: string, failureCode?: string, failureDetailCode?: string) => void
}>

export function createRunLogRecorder(input: Readonly<{
  database: DatabaseSync
  workLogPoints: AnalysisRunLogRowSource
  /** 这一单的逐次用量（每条 calls:1；由统一入口自己累计，不在这里拼 payload.tokens）。 */
  runUsageInputsOf?: (runId: string) => readonly import('@platform/agent-hall/ai/agentTurnUsage').AgentTurnUsage[] | undefined
}>): RunLogRecorder {
  const { database, workLogPoints, runUsageInputsOf } = input

  function write(
    runId: string,
    event: 'start' | 'finish' | 'fail' | 'stop' | 'skip',
    occurredAt: string,
    detailRefExtra?: Readonly<Record<string, unknown>>,
    payloadExtra?: Readonly<Record<string, unknown>>
  ): void {
    const provided = payloadExtra?.[WORK_LOG_ANALYSIS_SUMMARY_KEY]
    const summary = provided !== null && typeof provided === 'object' && !Array.isArray(provided)
      ? (provided as Readonly<Record<string, unknown>>)
      : undefined
    const row: AnalysisRunLogRow | undefined = workLogPoints.runLogRowFor(
      runId,
      event === 'start' ? 'running' : event === 'finish' ? 'succeeded' : event === 'fail' ? 'failed' : 'abandoned',
      summary
    )
    if (row === undefined || row.alreadyHasStatus) return
    const detailRef = detailRefExtra === undefined ? row.detailRef : { ...row.detailRef, ...detailRefExtra }
    const payload = payloadExtra === undefined ? (row.payload ?? {}) : { ...(row.payload ?? {}), ...payloadExtra }
    // 开始行只走「没有回调时的公共 API 兜底」（有回调时由编排器开的分段句柄写）；句柄只收终态。
    const handle = event === 'start' ? undefined : takeAnalysisRunTaskHandle(runId)
    if (handle !== undefined) {
      // 用量由统一入口累计（§9.11）：逐次调用报给句柄，终态行由句柄写 payload.tokens。
      for (const usage of runUsageInputsOf?.(runId) ?? []) handle.addUsage(usage)
      const extra = {
        occurredAt,
        titleKey: row.titleKey,
        ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
        detailRef,
        payload
      }
      if (event === 'finish') {
        handle.finish({
          occurredAt,
          titleKey: row.titleKey,
          ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
          detailRef,
          payload
        })
      } else if (event === 'fail') handle.fail('', extra)
      else if (event === 'skip') handle.stop('', { ...extra, terminal: 'skipped' })
      else handle.stop('', extra)
      return
    }
    const recordEvent = event === 'skip' ? 'stop' : event
    appendNextRecord(
      {
        workKey: row.workKey,
        actorId: row.actorKey,
        event: recordEvent,
        occurredAt,
        titleKey: row.titleKey,
        ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
        detailRef,
        payload,
        moduleId: row.moduleId,
        ...(event === 'skip' ? { terminal: 'skipped' as const } : {})
      },
      { throwOnFailure: true }
    )
  }

  return Object.freeze({
    started: (runId, startedAt) => write(runId, 'start', startedAt),
    succeeded: (runId, completedAt, payloadExtra) => write(runId, 'finish', completedAt, undefined, payloadExtra),
    finished: (runId, status, completedAt, failureCode, failureDetailCode) => {
      const runRow = database.prepare('select started_at, queued_at from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
      const run =
        runRow === undefined
          ? undefined
          : { startedAt: runRow.started_at === null ? null : String(runRow.started_at), queuedAt: String(runRow.queued_at) }
      const reconciled = failureDetailCode !== undefined && RECONCILED_RUN_DETAIL_CODES.includes(failureDetailCode)
      const endedAt = completedAt ?? run?.startedAt ?? run?.queuedAt ?? new Date().toISOString()
      const occurredAt = reconciled ? run?.startedAt ?? run?.queuedAt ?? endedAt : endedAt
      const outcome = analysisRunOutcomeOf({ status, failureCode: failureCode ?? null, failureDetailCode: failureDetailCode ?? null })
      // 规则拒收按内部状态落 stop/skip（事件过时→stopped、有效低分→skipped），不再写 fail。
      const event = outcome.display === 'declined'
        ? (outcome.internalStatus === 'skipped' ? 'skip' : 'stop')
        : (status === 'failed' ? 'fail' : status === 'skipped' ? 'skip' : 'stop')
      write(runId, event, occurredAt, {
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(failureDetailCode === undefined || failureDetailCode === null ? {} : { failureDetailCode }),
        ...(reconciled ? { reconciled: true } : {})
      })
    }
  })
}
