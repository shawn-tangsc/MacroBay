import { describe, expect, it, vi } from 'vitest'

import { etfFlowAnomalyHandoff } from './etfFlowAnomalyHandoff'
import { buildEtfFlowAnomalySignal } from '@capabilities/funds-ledger/browser'

const BASELINE_USD = 50_000_000
const TRADING_DAYS = [
  '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08',
  '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-14', '2026-09-15',
  '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21', '2026-09-22',
  '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-28', '2026-09-29',
  '2026-09-30', '2026-10-01', '2026-10-02'
]

function signalFor(asset: 'btc' | 'eth', windowFlows: readonly number[]) {
  const rows = TRADING_DAYS.map((tradingDate, index) => ({
    tradingDate,
    netFlowUsd: index < 20 ? BASELINE_USD : windowFlows[index - 20]!,
    observedAt: `${tradingDate}T00:00:00.000Z`
  }))
  return buildEtfFlowAnomalySignal({ asset, rows, asOf: '2026-10-04T06:00:00.000Z' })!
}

describe('ETF flow anomaly handoff', () => {
  it('hands the settled signals to the notification path and nothing else', async () => {
    const submit = vi.fn(async () => ({ kind: 'recorded' } as never))
    const handoff = etfFlowAnomalyHandoff(submit)
    await handoff.handOffSignals([
      signalFor('btc', [-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 2]),
      signalFor('eth', [-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])
    ])
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it('does nothing when the runtime has no submit port — the refresh itself must still finish', async () => {
    const handoff = etfFlowAnomalyHandoff(undefined)
    await expect(handoff.handOffSignals([signalFor('btc', [-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])])).resolves.toBeUndefined()
  })
})
