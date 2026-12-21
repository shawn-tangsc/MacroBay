import type { JobOwner, JobRuntime } from '@platform/jobs'

import {
  analysisRunEnqueuePolicy,
  createAnalysisRunEnqueuer as createBaseEnqueuer,
  type AnalysisRunFreezeEnqueueInput,
  type AnalysisRunFreezeEnqueueOutcome,
  type AnalysisRunFreezeJobBinding
} from './enqueue'
import { isStalledAnalysisRun } from './staleness'
import { analysisRunJobIds } from './jobIds'

export { analysisRunEnqueuePolicy }
export type { AnalysisRunFreezeEnqueueOutcome }

/** 冻结作业的身份与载荷领域字段：由拥有作业的装配方注入，平台不写具体作业 id/标题。 */
export type AnalysisRunEnqueueJobIdentity = Readonly<{
  handlerId: string
  definitionIdPrefix: string
  owner: JobOwner
  productId: string
  titleOf: (input: Readonly<{ analysisPhase: string }>) => string
}>

export type AnalysisRunEnqueueDeps = Readonly<{
  jobRuntime: Parameters<typeof createBaseEnqueuer>[0]['jobRuntime']
  repository: Parameters<typeof createBaseEnqueuer>[0]['repository']
  now: () => string
  job: AnalysisRunEnqueueJobIdentity
}>

/**
 * 分析运行入队（通用形状）：排冻结作业、等冻结边界、回报结果；陈尸判据用平台默认策略。
 * 冻结作业的 handler id、定义 id 前缀、归属与标题由装配注入。
 */
export function createAnalysisRunEnqueuer(
  deps: AnalysisRunEnqueueDeps
): (input: AnalysisRunFreezeEnqueueInput) => Promise<AnalysisRunFreezeEnqueueOutcome> {
  const job: AnalysisRunFreezeJobBinding = deps.job
  return createBaseEnqueuer({
    jobRuntime: deps.jobRuntime,
    repository: deps.repository,
    now: deps.now,
    job,
    isStalledRun: (run, now) => isStalledAnalysisRun({
      status: run.status as 'queued' | 'running',
      queuedAt: run.queuedAt,
      startedAt: run.startedAt
    }, now)
  })
}

/** 产品装配给通用入队注入的身份：handler id 由 productId 派生，前缀与标题由装配给。 */
export type AnalysisRunEnqueuerWiring = Readonly<{
  productId: string
  definitionIdPrefix: string
  titleOf: (input: Readonly<{ analysisPhase: string }>) => string
}>

/**
 * 产品薄装配入口：handler id 用 `analysisRunJobIds(productId).freezeSnapshot` 派生，
 * 不再由产品另写一份冻结作业 id；其余入队机制与 `createAnalysisRunEnqueuer` 相同。
 */
export function createAnalysisRunEnqueuerForProduct(
  deps: Readonly<{
    jobRuntime: Parameters<typeof createBaseEnqueuer>[0]['jobRuntime']
    repository: Parameters<typeof createBaseEnqueuer>[0]['repository']
    now: () => string
  }> & AnalysisRunEnqueuerWiring
): (input: AnalysisRunFreezeEnqueueInput) => Promise<AnalysisRunFreezeEnqueueOutcome> {
  return createAnalysisRunEnqueuer({
    jobRuntime: deps.jobRuntime,
    repository: deps.repository,
    now: deps.now,
    job: {
      handlerId: analysisRunJobIds(deps.productId).freezeSnapshot,
      definitionIdPrefix: deps.definitionIdPrefix,
      owner: 'product',
      productId: deps.productId,
      titleOf: deps.titleOf
    }
  })
}
