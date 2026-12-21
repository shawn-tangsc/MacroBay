/**
 * 产品薄装配：运行家务（重启对账、周期收尸、账本 queued 行翻 skipped）机制已迁入
 * `@platform/ai/analysis-run/run/analysisRunHousekeeping`；这里只注入本产品的两条作业定义 id。
 */
import type { JobContext, JobRuntime } from '@platform/jobs'
import { createAnalysisRunHousekeeping as createBase } from '@platform/ai/analysis-run/run/analysisRunHousekeeping'

import type { AnalysisRunModelRef, AnalysisRunService } from '../service/intelligence/analysis-runtime/analysisLines'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RUN_MARKET_ANALYSIS_JOB } from './marketAnalysisJobIds'

/**
 * 运行的家务：重启对账与周期性收尸——运行不许无声挂死。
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
  /** 这次启动读者选的模型；恢复补排的运行带着它入队。取不到就传 null。 */
  resolveModel?: () => Promise<AnalysisRunModelRef | null>
}>): Readonly<{
  recoverRuns: (payload: unknown, context: JobContext) => Promise<Readonly<{ dispatch: readonly { analysisRunId: string; eventGroupId: string }[] }> | void>
  sweepStalledRuns: (payload: unknown, context: JobContext) => Promise<Readonly<{ stalled: readonly string[] }> | void>
}> {
  return createBase({
    ...deps,
    jobIds: {
      freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      run: RUN_MARKET_ANALYSIS_JOB
    }
  })
}
