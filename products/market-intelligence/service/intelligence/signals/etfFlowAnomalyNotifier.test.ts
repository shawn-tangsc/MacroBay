import { describe, expect, it, vi } from 'vitest'

import { notificationDedupeBuilders } from '@platform/notifications/contracts/notificationDedupeKeys'

import { etfFlowSignalOutletPolicy } from '@capabilities/funds-ledger/browser'
import { buildEtfFlowAnomalySignal } from '@capabilities/funds-ledger/browser'
import { buildEtfFlowAnomalySignalRequest, notifyEtfFlowAnomalySignals } from './etfFlowAnomalyNotifier'

const BASELINE_USD = 50_000_000
const TRADING_DAYS = [
  '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08',
  '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-14', '2026-09-15',
  '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21', '2026-09-22',
  '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-28', '2026-09-29',
  '2026-09-30', '2026-10-01', '2026-10-02'
]
const AS_OF = '2026-10-04T06:00:00.000Z'
/** 生产默认是同一张表；用例显式传一份「开着」的表，免得以后总闸一关把发送用例也一起关掉。 */
const OPEN = { panel: true, notification: true } as const

/** 20 天基线（+5,000 万/天，中位数 5,000 万）+ 调用方给的三天。 */
function makeSignal(windowFlows: readonly number[], asset: 'btc' | 'eth' = 'btc') {
  const rows = TRADING_DAYS.map((tradingDate, index) => ({
    tradingDate,
    netFlowUsd: index < 20 ? BASELINE_USD : windowFlows[index - 20]!,
    observedAt: `${tradingDate}T00:00:00.000Z`
  }))
  const signal = buildEtfFlowAnomalySignal({ asset, rows, asOf: AS_OF })
  expect(signal?.readiness).toBe('available')
  return signal!
}

describe('ETF flow anomaly notification', () => {
  it('submits the same event id and lets the platform build the key from parameters', () => {
    const signal = makeSignal([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 2])
    const request = buildEtfFlowAnomalySignalRequest(signal)

    expect(request).toBeDefined()
    expect(request!.eventTypeId).toBe('market-intelligence.signal.triggered')
    expect(request!.producerId).toBe('market-intelligence.etf-flow-refresh')
    // The caller never carries a key of its own: the request holds the parameters only.
    expect('dedupeKey' in request!).toBe(false)
    expect(request!.dedupeVars).toMatchObject({ builder: 'moduleSignal', moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc', cadence: 'trading-day' })
    const vars = request!.dedupeVars
    if (vars.builder !== 'moduleSignal' || vars.cadence !== 'trading-day') throw new Error('expected a trading-day signal')
    expect(notificationDedupeBuilders.moduleSignal(vars)).toBe('module-signal:ETF:etf-flow-anomaly:BTC:2026-10-02')
    // Same trading day, same key: a late-arriving flow for that day must not ring a second time.
    expect(notificationDedupeBuilders.moduleSignal({ ...vars, observedAt: '2026-10-02T18:00:00.000Z' })).toBe(notificationDedupeBuilders.moduleSignal(vars))
    // The notification describes the trading day, not the instant the refresh ran.
    expect(request!.occurredAt).toBe(signal.observedAt)
    expect(request!.signalSeverity).toBe('high')
    expect(request!.rendered?.['zh-CN']!.title).toContain('BTC')
    expect(request!.rendered?.['zh-CN']!.title).toContain('净流出')
    expect(request!.rendered?.['en-US']!.title).toContain('outflow')
    // 正文写明「截至哪个交易日」：读者就是被这一句缺了误导的。
    expect(request!.rendered?.['zh-CN']!.body).toContain('截至 10-02 交易日')
    expect(request!.rendered?.['en-US']!.body).toContain('as of the 10-02 trading day')
    // No deeplink and no action: the shell cannot open a product page today, so a button here
    // would be a pointer that goes nowhere. The notification records the fact, nothing more.
    expect(request!.deeplink).toBeUndefined()
    expect(request!.actions).toEqual([])
  })

  it('turns the same rule into an inflow sentence when the three days are net buying', () => {
    const signal = makeSignal([BASELINE_USD, BASELINE_USD, BASELINE_USD * 2])
    const request = buildEtfFlowAnomalySignalRequest(signal)!
    expect(request.signalSeverity).toBe('high')
    expect(request.rendered?.['zh-CN']!.title).toContain('净流入')
    expect(request.rendered?.['zh-CN']!.body).toContain('净流入')
    expect(request.rendered?.['en-US']!.title).toContain('inflow')
    expect(request.rendered?.['en-US']!.body).toContain('net inflow')
  })

  it('switches to the plain variant when the multiple is only medium', () => {
    const signal = makeSignal([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD * 0.5])
    const request = buildEtfFlowAnomalySignalRequest(signal)!
    expect(request.signalSeverity).toBe('medium')
    expect(request.rendered?.['zh-CN']!.title).toContain('净流出')
    expect(request.rendered?.['en-US']!.title).toContain('outflow')
  })

  it('says nothing while the window is not well formed: "not judged yet" is not an event', () => {
    const rows = TRADING_DAYS.slice(-2).map(tradingDate => ({ tradingDate, netFlowUsd: -BASELINE_USD, observedAt: `${tradingDate}T00:00:00.000Z` }))
    const signal = buildEtfFlowAnomalySignal({ asset: 'btc', rows, asOf: AS_OF })!
    expect(signal.readiness).toBe('unavailable')
    expect(buildEtfFlowAnomalySignalRequest(signal)).toBeUndefined()
  })

  it('ignores signals from another rule: this notifier owns one event, not every signal', () => {
    const foreign = { ...makeSignal([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD]), ruleId: 'open-interest-spike' }
    expect(buildEtfFlowAnomalySignalRequest(foreign)).toBeUndefined()
  })

  // The outlet table is pinned here, not borrowed from production: the switch says whether the
  // reader may be told, and that answer must not be decided by whoever last edited the refresh.
  it('stays shut when the panel outlet is closed, whatever the notification flag says', async () => {
    const submit = vi.fn(async () => ({ kind: 'recorded' } as never))
    await notifyEtfFlowAnomalySignals(submit, [makeSignal([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])], { panel: false, notification: true })
    expect(submit).not.toHaveBeenCalled()

    await notifyEtfFlowAnomalySignals(submit, [makeSignal([-BASELINE_USD, -BASELINE_USD, -BASELINE_USD])], OPEN)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('ships a default outlet table that keeps both outlets on', () => {
    expect(etfFlowSignalOutletPolicy).toEqual({ panel: true, notification: true })
  })
})
