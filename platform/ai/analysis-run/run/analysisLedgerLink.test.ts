import { describe, expect, it } from 'vitest'

import { analysisLedgerRowForRun as marketAnalysisLedgerRowForRun } from '@platform/ai/analysis-run/run/analysisLedgerLink'

/**
 * 盘口/日历的那一笔链接（2026-12-01）。
 *
 * 真库事实：`session-slot-*` 40 行账本 `analysis_run_id` 全是 NULL → `triggerReasonOf` 查不到
 * 原因码 → 推送回落到信号键正则 → `schedule.*` 不匹配 → 盘口根本不推。表里有这个码、也推不出来，
 * 就是这个形状。这条用例钉的是「两个来源都认」。
 */
describe('which ledger row a frozen run is linked to', () => {
  it('prefers the attempt row the trigger line wrote', () => {
    expect(marketAnalysisLedgerRowForRun({ attemptLedgerId: 'mi-ledger-attempt', decisionRowId: 'mi-ledger-gate' }))
      .toBe('mi-ledger-attempt')
  })

  it('falls back to the row the significance gate wrote for a slot or calendar run', () => {
    // 盘口/日历没有 attempt 行：闸门自己写的行就是唯一来源，链不上就永远推不出去。
    expect(marketAnalysisLedgerRowForRun({ decisionRowId: 'mi-ledger-slot' })).toBe('mi-ledger-slot')
    expect(marketAnalysisLedgerRowForRun({ attemptLedgerId: undefined, decisionRowId: null })).toBeUndefined()
    expect(marketAnalysisLedgerRowForRun({})).toBeUndefined()
  })
})
