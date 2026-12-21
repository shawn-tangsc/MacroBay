import { describe, expect, it, vi } from 'vitest'

import type { JobHandler, JobRuntime } from '@platform/jobs'

import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } = analysisRunJobIds('market-intelligence')
import { DAILY_MACRO_ANALYSIS_JOB } from '@capabilities/macro-research'
import { calendarReleaseAnalysisScanDefinition } from '@capabilities/event-watch'
import { marketOpenSessionSlotsJobDefinition } from '@capabilities/market-open'
import { registerAnalysisRunJobs } from '@platform/ai/analysis-run/run/registerAnalysisRunJobs'
import { isRegisteredTriggerKey, isSignalTriggerKey } from '../analysis-runtime/analysisTriggerSourcePolicy'

const productJobWiring = {
  productId: 'market-intelligence',
  definitionIdPrefix: 'market-analysis:',
  sessionSlotsDefinition: marketOpenSessionSlotsJobDefinition('market-intelligence'),
  dailyMacroJobId: DAILY_MACRO_ANALYSIS_JOB,
  calendarReleaseAnalysisDefinition: calendarReleaseAnalysisScanDefinition(),
  isRegisteredTriggerKey,
  ownsAttemptRow: isSignalTriggerKey
}

/**
 * 周档键在冻结入口的登记（2026-12-14）。
 *
 * 周档链路除了「组被清扫删掉」还有另一半：`market-state.weekly.<ISO 周>` 不在冻结入口的登记里，
 * 组活下来也会在冻结这一步被拒成 `analysis-trigger-key-unregistered`——运行行一条都排不出来。
 * 这里钉住周档键能过冻结入口，和每日兜底那条同形。
 */
describe('weekly regime trigger key registration', () => {
  it('lets the weekly regime key through the freeze entry', async () => {
    const handlers = new Map<string, JobHandler>()
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler) } as unknown as JobRuntime
    const freezeSnapshot = vi.fn(async () => undefined)
    registerAnalysisRunJobs(runtime, {
      freezeSnapshot, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(),
      sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined)
    }, productJobWiring)
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({
      eventGroupId: 'mi-eg-weekly-1', triggerKey: 'market-state.weekly.2026-W51',
      analysisPhase: 'initial', asOf: '2026-12-14T00:00:00.000Z', moduleId: 'market-state'
    } as never, context)
    expect(freezeSnapshot).toHaveBeenCalledTimes(1)
  })
})
