import { describe, expect, it } from 'vitest'

import type { AnalysisIoRow } from '@platform/ai/analysis-run/store/ioStore'
import { readAnalysisRunRawOutput } from './analysisRunRawOutput'

/**
 * 「看模型原始输出」的读口（用户 2026-11-30）。
 *
 * 读者点开它，是为了回答「模型到底回了什么」——所以它只给模型的回答，不给提示词；
 * 回答里出现凭据一律先脱敏再出库；读不出来的那几档分得开，不合成一句「没有」。
 */
function row(overrides: Partial<AnalysisIoRow> & Pick<AnalysisIoRow, 'callIndex'>): AnalysisIoRow {
  return {
    id: `mi-io-${overrides.callIndex}`, schemaVersion: 1, analysisRunId: 'mi-ar-1', callKind: 'initial',
    modelProviderId: 'p', modelId: 'm', promptVersion: 'v', timeoutMs: null,
    prompt: { state: 'read', value: [{ role: 'user', content: 'SECRET_PROMPT_BODY' }] }, promptBytes: 10, promptSha256: null,
    output: { state: 'read', value: { conclusion: { summary: '偏空' } } }, outputBytes: 10, outputSha256: null,
    outputStatus: 'answered', failureDetailCode: null, withheldReason: null,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z',
    ...overrides
  } as AnalysisIoRow
}

describe('readAnalysisRunRawOutput', () => {
  it('returns the model answer, never the prompt, and redacts credentials', () => {
    const view = readAnalysisRunRawOutput([
      row({ callIndex: 1, output: { state: 'read', value: { note: 'key sk-abc123456789012345678901234567890 leaked' } } }),
      row({ callIndex: 2 })
    ])
    const all = view.calls.map(call => call.text ?? '').join('\n')
    expect(all).not.toContain('SECRET_PROMPT_BODY')
    expect(all).not.toContain('sk-abc123456789012345678901234567890')
    expect(all).toContain('[REDACTED]')
    expect(view.calls[0]?.redacted).toBe(true)
    expect(view.calls.map(call => call.callIndex)).toEqual([1, 2])
  })

  it('keeps "nothing was kept" apart from "cannot be read"', () => {
    const view = readAnalysisRunRawOutput([
      row({ callIndex: 1, output: { state: 'absent' } }),
      row({ callIndex: 2, output: { state: 'corrupt' } })
    ])
    expect(view.calls.map(call => call.state)).toEqual(['absent', 'corrupt'])
    expect(view.calls.every(call => call.text === null)).toBe(true)
  })

  it('bounds each answer so a huge reply cannot freeze the drawer', () => {
    const view = readAnalysisRunRawOutput([row({ callIndex: 1, output: { state: 'read', value: 'x'.repeat(50_000) } })])
    expect(view.calls[0]?.truncated).toBe(true)
    expect((view.calls[0]?.text ?? '').length).toBeLessThanOrEqual(4_000)
  })

  it('returns an empty view when the run has no calls recorded', () => {
    expect(readAnalysisRunRawOutput([])).toEqual({ calls: [], totalCalls: 0 })
  })
})
