import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '@capabilities/briefing/browser'
import { marketRuntimeLine } from '../analysis-runtime/marketRuntimeLine'

/**
 * 推送结局表要**每次运行都有一行**（用户 2026-12-13）。
 *
 * 19:58 那次手动运行成功了、结论也写了，但 `mi_analysis_push_outcome` 没有这一行——事后分不清
 * 「因为手动所以不推」和「评估根本没跑」。判据：手动那次记 `skipped` + `manual-run`；
 * 信号那次该推的照旧推（不因为这次补行把决定改掉）。
 */
const now = '2026-12-13T11:59:30.000Z'

const run = (triggerKey: string, moduleId: string | null = 'market-state'): AnalysisRun => ({
  id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId,
  eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
  analysisPhase: 'initial', triggerKey, status: 'running', attempt: 1,
  policyVersion: 'p', promptVersion: 'v3', skillVersion: 'v1', outputSchemaVersion: 3, queuedAt: now
} as never)

const output = { scenarios: [], conclusion: { direction: 'range', summary: '结论一句。' } } as never
const snapshot = { id: 'mi-es-1', eventGroupId: 'mi-eg-1', asOf: now } as never

function deps(input: Readonly<{ reasonCode?: string; notify?: boolean }> = {}) {
  const recordPushOutcome = vi.fn()
  const notifyAnalysisConclusion = vi.fn(async () => undefined)
  return {
    recordPushOutcome,
    notifyAnalysisConclusion,
    value: {
      repository: {
        getEventGroup: () => ({ currentSummaryId: null }),
        latestSummaryVersion: () => 0,
        commitSuccessfulAnalysis: vi.fn(),
        triggerReasonOf: () => input.reasonCode,
        recordPushOutcome
      },
      snapshot, now, idFactory: () => 'x1', timeZone: 'Asia/Shanghai',
      logPushDiagnostic: vi.fn(),
      // 生产装配里通知口是接上的；判别据要先过这一关，否则先落的是 wiring 那条跳过行。
      notifyAnalysisConclusion
    } as never
  }
}

describe('手动运行也要留一行结局', () => {
  it('records skipped + manual-run for a reader-triggered run', async () => {
    const { recordPushOutcome, notifyAnalysisConclusion, value } = deps()
    await marketRuntimeLine.persist(run('manual.refresh'), output, value)
    expect(notifyAnalysisConclusion).not.toHaveBeenCalled()
    expect(recordPushOutcome).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'mi-ar-1', state: 'skipped', reason: 'manual-run'
    }))
  })

  it('records the reason that kept a code out of the entry table', async () => {
    const { recordPushOutcome, value } = deps({ reasonCode: 'market-state-cooldown' })
    await marketRuntimeLine.persist(run('signal.market-state.range-break'), output, value)
    expect(recordPushOutcome).toHaveBeenCalledWith(expect.objectContaining({
      state: 'skipped', reason: 'code-not-in-entry-table'
    }))
  })

  it('leaves the push decision alone for a run that is eligible', async () => {
    const { recordPushOutcome, notifyAnalysisConclusion, value } = deps({ reasonCode: 'market-state-reading-flip', notify: true })
    await marketRuntimeLine.persist(run('signal.market-state.reading-flip'), output, value)
    // 该推的那次要真去推；跳过行不该在这一步冒出来抢位置。
    expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)
    expect(recordPushOutcome).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'skipped' }))
  })
})
