import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from './analysisDiagnosticLog'
import { pushDiagnosticToAnalysisLog } from './analysisPushDiagnostics'

/**
 * 推送留痕落点（2026-12-08）：登记过产品日志就写 `app.log`，没登记退回 stdout。
 *
 * 真机教训：主进程 stdout 不进 `app.log`，`MI_ANALYSIS_` 在日志里 0 次——「没推 / 被拒 / 跳过」
 * 事后一条都查不到。这条用例钉「登记了就必须走那条腿」。
 */
afterEach(() => resetAnalysisDiagnosticLog())

describe('push diagnostics go to the product log when one is registered', () => {
  it('routes a skip to info and a failure to warn, keeping the marker and fields', () => {
    const log = vi.fn()
    setAnalysisDiagnosticLog(log)
    pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-1', stage: 'wiring', reason: 'notifier-not-wired' })
    pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: 'mi-ar-2', stage: 'notify', error: 'Error:boom' })
    expect(log).toHaveBeenNthCalledWith(1, 'info', 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', {
      runId: 'mi-ar-1', stage: 'wiring', reason: 'notifier-not-wired'
    })
    expect(log).toHaveBeenNthCalledWith(2, 'warn', 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', {
      runId: 'mi-ar-2', stage: 'notify', error: 'Error:boom'
    })
  })

  it('falls back to stdout when nothing is registered (headless, narrow tests)', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-3', stage: 'wiring', reason: 'notifier-not-wired' })
      expect(spy).toHaveBeenCalledWith(expect.stringContaining('MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED'))
    } finally {
      spy.mockRestore()
    }
  })
})
