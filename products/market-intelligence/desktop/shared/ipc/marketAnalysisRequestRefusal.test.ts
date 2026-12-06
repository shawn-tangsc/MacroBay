import { describe, expect, it, vi } from 'vitest'

import { describeRequestRefusal } from './marketAnalysisRequestRefusal'

/**
 * 渲染层收到的主进程拒绝 → 一句能行动的话（2026-12-07 真机：点「立即分析」只看到「请稍后重试」，
 * 日志里却是 `analysis-invalid-output-schema`）。
 *
 * 三条判据：已知码必须落到各自那一档；运行码要认出「这次跑过了但没成」；表外码仍落兜底，
 * 但**原始串与原因必须留在日志里**——不把「为什么」丢在这一层。
 */
describe('请求被拒的归因', () => {
  const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined)

  it('maps every known request refusal to its own reason', () => {
    const cases: readonly [string, string][] = [
      ['analysis-already-available', 'already-available'],
      ['analysis-initial-request-unavailable', 'not-ready'],
      ['analysis-provider-not-ready', 'provider-not-ready'],
      ['analysis-missing-evidence', 'insufficient-evidence'],
      ['analysis-snapshot-invalid', 'internal-failure']
    ]
    for (const [message, expected] of cases) {
      expect(describeRequestRefusal(new Error(message), '/'), message).toBe(expected)
    }
  })

  it('recognises a run-level failure folded into the request-level reason', () => {
    const spy = warn()
    try {
      expect(describeRequestRefusal(new Error('Error: analysis-run-rejected'), '/')).toBe('failed')
      const logged = spy.mock.calls.map(call => String(call[1])).join('\n')
      expect(logged).toContain('run-rejected')
      expect(logged).not.toContain('unmapped')
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps the raw code in the log for a code it cannot name', () => {
    const spy = warn()
    try {
      expect(describeRequestRefusal(new Error('Error: analysis-something-brand-new'), '/')).toBe('failed')
      const logged = spy.mock.calls.map(call => String(call[1])).join('\n')
      expect(logged).toContain('unmapped')
      expect(logged).toContain('analysis-something-brand-new')
    } finally {
      spy.mockRestore()
    }
  })
})
