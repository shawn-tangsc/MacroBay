import type { JobContext, JobRuntime } from '@platform/jobs'

import type { AnalysisRunModelRef, AnalysisRunService } from '../analysis/analysisLineRegistry'
import { freezeFailureReasonCodeOf, signalFreezeFailureCodes } from '@platform/ai/analysis-run/freeze/reasonCodes'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RUN_MARKET_ANALYSIS_JOB } from './marketAnalysisJobIds'

/**
 * 运行的家务：重启对账与周期性收尸。
 *
 * 两件事同属一条不变量——**运行不许无声挂死**：重启后不可能还有代码在跑，判「被打断」；
 * 进程活着但调用/作业没了，由周期清点判「卡住」。放在这里是因为装配文件已经到体积基线，
 * 而这段语义完整、可以单独读。
 */
export function createAnalysisRunHousekeeping(deps: Readonly<{
  isEnabled: () => Promise<boolean>
  runs: Pick<AnalysisRunService, 'recover' | 'sweepStalled'>
  jobRuntime: Pick<JobRuntime, 'listRuns'>
  /** 账本行的读写口：作业死了要把「已排队」那一行翻走，否则它会永远停在 queued。 */
  ledger: Readonly<{
    get: (id: string) => Readonly<{ decision: string }> | undefined
    skip: (id: string, reasonCode: string) => void
  }>
  /**
   * 这次启动读者选的模型；恢复补排的运行带着它入队。取不到就传 null——
   * 调用层会在发出请求前再拦一次（解析不出来就落 `analysis-provider-not-ready`）。
   */
  resolveModel?: () => Promise<AnalysisRunModelRef | null>
}>): Readonly<{
  recoverRuns: (payload: unknown, context: JobContext) => Promise<Readonly<{ dispatch: readonly { analysisRunId: string; eventGroupId: string }[] }> | void>
  sweepStalledRuns: (payload: unknown, context: JobContext) => Promise<Readonly<{ stalled: readonly string[] }> | void>
}> {
  return {
    recoverRuns: async (_payload, context) => {
      if (!await deps.isEnabled()) return
      // 模型选择在读之前先取：恢复补排的运行必须带着它，不能留给调用层去猜默认供应商。
      const model = deps.resolveModel ? await deps.resolveModel().catch(() => null) : null
      // 启动先清陈尸（用户 2026-12-08：一条运行卡在 running 47 分钟，把后续点击全挡住）。
      // 定时扫是 15 分钟阈值 + 时钟拍；进程重启那一刻不会跑，所以上一进程遗留的 running 只能在这里收。
      const reapedAtStartup = deps.runs.sweepStalled()
      if (reapedAtStartup.length > 0) {
        await context.log({
          level: 'warn',
          message: `Reaped ${reapedAtStartup.length} zombie market analysis run(s) at startup.`,
          metadata: { analysisRunIds: reapedAtStartup }
        })
      }
      const recovery = deps.runs.recover({ model })
      // The service can only write rows; this is the only place that can hand a recovered
      // run to the job runtime, and the freeze path is not available to it (recovery
      // analyses a snapshot that already exists, so there is nothing to freeze). A run
      // that still has a live job is left alone: dispatching it twice would make the
      // second run job fail on `claimRun`.
      const dispatch = recovery.dispatch.filter(run => deps.jobRuntime.listRuns({
        handlerId: RUN_MARKET_ANALYSIS_JOB,
        statuses: ['queued', 'running'],
        payload: { analysisRunId: run.analysisRunId },
        limit: 1
      }).length === 0)
      await context.log({
        level: 'info',
        message: `Recovered ${recovery.failed.length} market analysis run(s); expired ${recovery.stale.length}; dispatching ${dispatch.length}.`,
        metadata: { failed: recovery.failed.length, stale: recovery.stale.length, dispatching: dispatch.length, modelSelected: model !== null }
      })
      return { dispatch }
    },
    sweepStalledRuns: async (_payload, context) => {
      if (!await deps.isEnabled()) return
      const stalled = deps.runs.sweepStalled()
      // 一条都不必写日志噪音；有陈尸时必须留下痕迹——「跑了两分钟什么都没给」正是没有痕迹的那次。
      if (stalled.length > 0) {
        await context.log({
          level: 'warn',
          message: `Interrupted ${stalled.length} stalled market analysis run(s).`,
          metadata: { analysisRunIds: stalled }
        })
      }
      // 同一条钟上收第二类陈尸：账本说「已排队」、对应的冻结作业却已经终态失败/取消。
      // 作业死掉的那一刻可能来不及回写（超时、进程消失），这里按作业表兜底。
      const abandoned = abandonQueuedAttemptsWithoutLiveJob(deps)
      if (abandoned.length > 0) {
        await context.log({
          level: 'warn',
          message: `Marked ${abandoned.length} queued signal attempt(s) skipped: their freeze job is gone.`,
          metadata: { attemptLedgerIds: abandoned }
        })
      }
      return { stalled }
    }
  }
}

/**
 * 把「账本 queued、冻结作业已终态失败/取消」的行翻成 skipped。
 *
 * 判据只看两样：作业表里存在这条尝试的**终态失败**作业，且账本行仍是 `queued`。还在排队/运行的
 * 作业不算——那正是「已排队」的正常含义，不许误翻。
 */
function abandonQueuedAttemptsWithoutLiveJob(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'listRuns'>
  ledger: Readonly<{ get: (id: string) => Readonly<{ decision: string }> | undefined; skip: (id: string, reasonCode: string) => void }>
}>): readonly string[] {
  const terminal = deps.jobRuntime.listRuns({
    handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
    statuses: ['failed', 'cancelled'],
    newestFirst: true,
    limit: 200
  })
  const flipped: string[] = []
  for (const run of terminal) {
    const payload = run.payload as { attemptLedgerId?: unknown } | null
    const attemptLedgerId = payload?.attemptLedgerId
    if (typeof attemptLedgerId !== 'string' || attemptLedgerId.length === 0) continue
    const row = deps.ledger.get(attemptLedgerId)
    if (row?.decision !== 'queued') continue
    // 与冻结作业那一侧同一个分类器（架构师 阻断 3）：作业被取消/超时这类是临时，读不出按永久。
    // 写旧混因码会让临时失败被永久标记成不可重试——本次要修的问题的第二个入口。
    const jobRun = run as { failureCode?: unknown; lastError?: unknown; status?: unknown }
    // 与冻结作业那一侧同一处判定与日志（`freezeFailureReasonCodeOf`）：临时可重试、永久要能复核。
    const reason = freezeFailureReasonCodeOf(
      jobRun.failureCode ?? jobRun.lastError ?? jobRun.status,
      'MI_ANALYSIS_FREEZE_FAILURE_PERMANENT'
    )
    deps.ledger.skip(attemptLedgerId, reason === 'transient'
      ? signalFreezeFailureCodes.transient
      : signalFreezeFailureCodes.permanent)
    flipped.push(attemptLedgerId)
  }
  return flipped
}
