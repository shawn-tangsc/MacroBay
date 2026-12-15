// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MANUAL_MACRO_REFUSAL_CODES, pushManualMacroConclusion, startManualMacroRead } from './manualMacroClient'
import { macroDrawerActionsText } from '../../pages/intelligence/macroDrawerActionsCopy'

/**
 * 拒绝码的界面侧（Chief 2026-12-07）：已知码各自有句子；**认不出的码不许悄悄折成通用句**——
 * 先打 `[mi-manual-macro-refused]` 带原始 name/message，再回通用码。
 * 真机那次 `analysis-event-group-invalid` 被折成「请求没有完成」，谁也不知道是哪一步。
 */
const invoke = vi.fn()

beforeEach(() => {
  invoke.mockReset()
  ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
})

afterEach(() => {
  delete (window as unknown as { platform?: unknown }).platform
})

const wireError = (code: string): Error =>
  new Error(`Error invoking remote method 'marketAnalysis.startManualMacroRead': Error: ${code}`)

describe('手动宏观解读的拒绝码', () => {
  it('已知码原样带出来，界面能指认是哪一步', async () => {
    invoke.mockRejectedValueOnce(wireError('analysis-event-group-invalid'))
    await expect(startManualMacroRead()).resolves.toEqual({ state: 'failed', reason: 'analysis-event-group-invalid' })
    invoke.mockRejectedValueOnce(wireError('macro-input-unavailable'))
    await expect(startManualMacroRead()).resolves.toEqual({ state: 'failed', reason: 'macro-input-unavailable' })
  })

  it('认不出的码打日志再回通用码，不许静默', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    invoke.mockRejectedValueOnce(new Error('some-unmapped-failure'))
    await expect(pushManualMacroConclusion()).resolves.toEqual({ state: 'failed', reason: 'analysis-request-failed' })
    expect(warn).toHaveBeenCalledWith('[mi-manual-macro-refused]', 'Error', 'some-unmapped-failure')
    warn.mockRestore()
  })

  it('每个已知码在中英文案表里都有一句自己的话（码与文案两向对齐）', () => {
    for (const code of MANUAL_MACRO_REFUSAL_CODES) {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const sentences = macroDrawerActionsText(language).failures
        expect(sentences[code], `${language}:${code}`).toBeTruthy()
        expect(sentences[code]).not.toBe(macroDrawerActionsText(language).failureFallback)
      }
    }
    // 文案表里也不许多出没人会产生的码（死键）。
    const zhCodes = Object.keys(macroDrawerActionsText('zh-CN').failures).sort()
    expect(zhCodes).toEqual([...MANUAL_MACRO_REFUSAL_CODES].sort())
  })
})
