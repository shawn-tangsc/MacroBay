import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { pushDiagnosticToAnalysisLog, resetMissingSinkReportForTest } from './analysisPushDiagnostics'

/**
 * 推送留痕落点（2026-12-08）：登记过产品日志就写 `app.log`，没登记退回 stdout。
 *
 * 真机教训：主进程 stdout 不进 `app.log`，`MI_ANALYSIS_` 在日志里 0 次——「没推 / 被拒 / 跳过」
 * 事后一条都查不到。这条用例钉「登记了就必须走那条腿」。
 */
afterEach(() => {
  resetAnalysisDiagnosticLog()
  resetMissingSinkReportForTest()
  vi.restoreAllMocks()
})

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

describe('a missing product log must say so', () => {
  it('reports once that the sink is missing, instead of quietly writing to stdout', () => {
    // 2026-12-09：`app.log` 里 0 条 `MI_ANALYSIS_` 时，没人分得清「没发生」与「出口没登记」。
    resetAnalysisDiagnosticLog()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-1', stage: 'wiring', reason: 'notifier-not-wired' })
    pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-2', stage: 'wiring', reason: 'notifier-not-wired' })
    // 自报一次（不刷屏），事件本身仍然照原样落 stdout——事实不丢。
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('MI_ANALYSIS_DIAGNOSTIC_SINK_MISSING')
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('stays quiet once a real product log is registered', () => {
    const registered = vi.fn()
    setAnalysisDiagnosticLog(registered)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    pushDiagnosticToAnalysisLog({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-3', stage: 'wiring', reason: 'notifier-not-wired' })
    expect(warn).not.toHaveBeenCalled()
    expect(registered).toHaveBeenCalledTimes(1)
  })
})
