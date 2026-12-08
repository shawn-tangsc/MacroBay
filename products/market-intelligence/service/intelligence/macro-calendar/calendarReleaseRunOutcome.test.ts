import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '../../../contracts/marketAnalysisRunContracts'
import type { SignalTriggerLedgerState } from '../analysis/signalAnalysisState'
import { calendarReleaseRunOutcome } from './calendarReleaseRunOutcome'

/**
 * 「跑成没成」这一层：账本行与运行行合起来才是答案。
 *
 * 2026-12-08 的缺陷就出在这里：额度拒绝时运行行根本不存在，从前一律回 `pending`，于是待跑行永远
 * 停在 `queued`。这一组把四种答案钉住，也钉住「不许把没有答案当成成功或失败」。
 */

const ledger = (overrides: Partial<SignalTriggerLedgerState> = {}): SignalTriggerLedgerState => ({
  changeHash: 'k', decision: 'queued', reasonCode: 'signal-high-triggered', analysisRunId: null, ...overrides
})

const run = (status: AnalysisRun['status']): AnalysisRun => ({ status } as AnalysisRun)

const outcomeOf = (input: Readonly<{
  state?: SignalTriggerLedgerState
  run?: AnalysisRun
}>) => calendarReleaseRunOutcome({
  dedupeKey: 'k',
  listLatest: () => (input.state === undefined ? [] : [input.state]),
  getRun: () => input.run
})

describe('发布分析的运行结局', () => {
  it('运行行在：按它的状态答', () => {
    expect(outcomeOf({ state: ledger({ analysisRunId: 'r1' }), run: run('succeeded') })).toBe('succeeded')
    expect(outcomeOf({ state: ledger({ analysisRunId: 'r1' }), run: run('queued') })).toBe('pending')
    expect(outcomeOf({ state: ledger({ analysisRunId: 'r1' }), run: run('running') })).toBe('pending')
    expect(outcomeOf({ state: ledger({ analysisRunId: 'r1' }), run: run('failed') })).toBe('failed')
  })

  it('额度拒绝（账本 skipped + 额度码，没有运行行）是终态，带原因码回给扫描方', () => {
    expect(outcomeOf({ state: ledger({ decision: 'skipped', reasonCode: 'day-budget-exhausted' }) }))
      .toEqual({ state: 'refused', reasonCode: 'day-budget-exhausted' })
    expect(outcomeOf({ state: ledger({ decision: 'skipped', reasonCode: 'module-day-budget-exhausted' }) }))
      .toEqual({ state: 'refused', reasonCode: 'module-day-budget-exhausted' })
  })

  it('别的跳过理由（合并窗）不是终态：回 pending，下一拍再来', () => {
    expect(outcomeOf({ state: ledger({ decision: 'skipped', reasonCode: 'interval-active' }) })).toBe('pending')
    // 账本按保留期清掉、或行在运行行还没写：都是「没有答案」，不许当成功/失败。
    expect(outcomeOf({})).toBe('pending')
    expect(outcomeOf({ state: ledger({ analysisRunId: 'r1' }) })).toBe('pending')
  })
})
