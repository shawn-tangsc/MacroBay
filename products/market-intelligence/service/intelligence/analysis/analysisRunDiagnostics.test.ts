import { afterEach, describe, expect, it, vi } from 'vitest'

import { analysisDiagnosticLog, resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { persistRunWithDiagnostics } from './analysisRunDiagnostics'

/**
 * 存盘失败的**取证**（用户 2026-12-11：12 次分析全 `analysis-storage-failed`，日志里一条异常都没有）。
 *
 * 钉三件：异常消息与 stack 前 3 行进平台日志口；返回值带 detail（调用方写 failure_detail_code）；
 * 仍然只记录、不改判据（落库失败照旧返回 ok:false）。
 */
afterEach(() => resetAnalysisDiagnosticLog())

describe('存盘失败取证', () => {
  it('writes the real exception to the platform log sink, not just the bare console', async () => {
    const lines: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((level, event, fields) => lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }))
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    const outcome = await persistRunWithDiagnostics('mi-ar-1', async () => {
      const error = new Error('UNIQUE constraint failed: mi_analysis_summaries.event_group_id, mi_analysis_summaries.version')
      error.stack = 'Error: boom\n    at insert (store.ts:1)\n    at commit (store.ts:2)'
      throw error
    })
    log.mockRestore()

    expect(outcome).toEqual({
      ok: false,
      detail: 'UNIQUE constraint failed: mi_analysis_summaries.event_group_id, mi_analysis_summaries.version'
    })
    // 平台日志口收到一行：marker + 真实消息 + stack 前 3 行。
    const entry = lines.find(line => line.event === 'analysis-storage-failed')
    expect(entry).toBeDefined()
    const payload = entry!.fields!.line as string
    expect(payload).toContain('MI_ANALYSIS_STORAGE_FAILED')
    expect(payload).toContain('UNIQUE constraint failed')
    expect(payload).toContain('at insert')
  })

  it('returns ok when the persist succeeded', async () => {
    await expect(persistRunWithDiagnostics('mi-ar-1', async () => undefined)).resolves.toEqual({ ok: true })
  })
})
