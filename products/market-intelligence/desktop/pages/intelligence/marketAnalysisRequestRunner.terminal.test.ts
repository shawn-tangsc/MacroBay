import { describe, expect, it, vi } from 'vitest'

import { createAnalysisRequestRunner } from './marketAnalysisRequestRunner'
import { analysisTimelineRefreshPolicy } from './analysisTimelineRefreshPolicy'

/**
 * 非失败终态（2026-12-20 界面设计复核）：stale / skipped / cancelled / superseded 结束但没有产出，
 * 不能套 `requestState='failed'`（首页会显示「这次没跑成，可点重新分析」）。
 */
function harness(status: string) {
  const states: string[] = []
  const failures: Array<string | undefined> = []
  const runner = createAnalysisRequestRunner({
    policy: { ...analysisTimelineRefreshPolicy, maxPollAttempts: 1, pollIntervalMs: 0 },
    load: async () => ({
      entries: [],
      attempt: { id: 'run-1', status, failureCode: status === 'stale' ? 'analysis-event-stale' : null, queuedAt: '2026-12-20T02:00:00.000Z', evidenceCount: 0 }
    }),
    latestEntryId: () => undefined,
    retryRunId: () => undefined,
    setRequestState: (state) => { states.push(state) },
    setRequestFailure: (failure) => { failures.push(failure) },
    pollTimer: { current: undefined },
    client: {
      requestInitialAnalysis: vi.fn(async () => ({ state: 'queued' as const }))
    } as never,
    requestNewsInterpretation: vi.fn(async () => ({ state: 'queued' as const })) as never
  })
  return { runner, states, failures }
}

describe('分析请求终态：非失败不设 failed', () => {
  it.each(['stale', 'skipped', 'cancelled', 'superseded'])('%s → requestState=not-published，且不带失败原因', async (status) => {
    const h = harness(status)
    await h.runner.requestInitialAnalysis()
    expect(h.states.at(-1)).toBe('not-published')
    expect(h.failures.every(entry => entry === undefined)).toBe(true)
  })

  it('真失败（failed / invalid-output）仍然 requestState=failed + requestFailure=run', async () => {
    for (const status of ['failed', 'invalid-output']) {
      const h = harness(status)
      await h.runner.requestInitialAnalysis()
      expect(h.states.at(-1), status).toBe('failed')
      expect(h.failures.at(-1), status).toBe('run')
    }
  })
})
