import type { AnalysisRun as ProductAnalysisRun } from '@capabilities/briefing/browser'
import {
  createAnalysisRunService as createPlatformRunService,
  type AnalysisRunDispatch as PlatformAnalysisRunDispatch,
  type AnalysisRunEnqueueInput as PlatformAnalysisRunEnqueueInput,
  type AnalysisRunModelRef as PlatformAnalysisRunModelRef,
  type AnalysisRunRecovery as PlatformAnalysisRunRecovery,
  type AnalysisRunService as PlatformAnalysisRunService
} from '@platform/ai/analysis-run/run/service'
import { lineFor } from './analysisLineRegistry'

/** 本产品的运行行策略（版本、账本前缀、重启窗口）。平台服务的内核不写死这些产品值。 */
export const analysisRunPolicy = Object.freeze({
  version: 'cryptoMarketAnalysisTriggerPolicy.v1',
  triggerLedgerIdPrefix: 'mi-ledger-',
  restartInitialWindowMs: 30 * 60 * 1_000
})

export type AnalysisRunDispatch = PlatformAnalysisRunDispatch
export type AnalysisRunRecovery = PlatformAnalysisRunRecovery
export type AnalysisRunModelRef = PlatformAnalysisRunModelRef
export type AnalysisRunEnqueueInput = PlatformAnalysisRunEnqueueInput
export type AnalysisRunService = PlatformAnalysisRunService<ProductAnalysisRun>

export function createAnalysisRunService(
  deps: Parameters<typeof createPlatformRunService<ProductAnalysisRun>>[0]
): AnalysisRunService {
  return createPlatformRunService<ProductAnalysisRun>(deps, { policy: analysisRunPolicy, lineFor })
}
