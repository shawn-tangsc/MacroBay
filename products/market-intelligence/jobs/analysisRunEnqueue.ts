/**
 * 产品薄装配：分析运行入队形状已迁入 `@platform/ai/analysis-run/run/analysisRunEnqueue`；
 * 这里只注入本产品的冻结作业身份（handler id、定义 id 前缀、归属、标题）。
 */
import type { AnalysisPhase, AnalysisKind } from '@capabilities/briefing/browser'
import {
  analysisRunEnqueuePolicy,
  type AnalysisRunFreezeEnqueueInput,
  type AnalysisRunFreezeEnqueueOutcome
} from '@platform/ai/analysis-run/run/enqueue'
import { createAnalysisRunEnqueuer as createPlatformAnalysisRunEnqueuer } from '@platform/ai/analysis-run/run/analysisRunEnqueue'

import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } = analysisRunJobIds('market-intelligence')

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
    }
  })
}
