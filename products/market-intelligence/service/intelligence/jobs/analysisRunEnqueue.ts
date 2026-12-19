import type { AnalysisPhase, AnalysisKind } from '@capabilities/briefing/browser'
import {
  analysisRunEnqueuePolicy,
  createAnalysisRunEnqueuer as createPlatformAnalysisRunEnqueuer,
  type AnalysisRunFreezeEnqueueOutcome,
  type AnalysisRunFreezeEnqueueInput
} from '@platform/ai/analysis-run/run/enqueue'
import { isStalledAnalysisRun } from '@platform/ai/analysis-run'

import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'

/**
 * 产品侧对平台入队机制的绑定：只给领域常量（冻结作业 id 前缀/归属/标题、陈尸判据），
 * 入队、单飞、冻结观察与结果档位都在 `@platform/ai/analysis-run/run/enqueue`。
 */
export { analysisRunEnqueuePolicy }
export type EnqueueAnalysisRunOutcome = AnalysisRunFreezeEnqueueOutcome

export type EnqueueAnalysisRunInput = Readonly<Omit<AnalysisRunFreezeEnqueueInput, 'analysisKind' | 'analysisPhase'> & {
  analysisKind: AnalysisKind
  analysisPhase: AnalysisPhase
}>

export function createAnalysisRunEnqueuer(deps: Readonly<{
  jobRuntime: Parameters<typeof createPlatformAnalysisRunEnqueuer>[0]['jobRuntime']
  repository: Parameters<typeof createPlatformAnalysisRunEnqueuer>[0]['repository']
  now: () => string
}>): (input: EnqueueAnalysisRunInput) => Promise<EnqueueAnalysisRunOutcome> {
  return createPlatformAnalysisRunEnqueuer({
    ...deps,
    job: {
      handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      definitionIdPrefix: 'market-analysis:manual-freeze:',
      owner: 'product',
      productId: 'market-intelligence',
      titleOf: (input) => input.analysisPhase === 'correction'
        ? 'Refresh market analysis snapshot'
        : 'Freeze first market analysis snapshot'
    },
    isStalledRun: (run, now) => isStalledAnalysisRun({
      status: run.status as 'queued' | 'running',
      queuedAt: run.queuedAt,
      startedAt: run.startedAt
    }, now)
  })
}
