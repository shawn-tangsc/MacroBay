import { describe, expect, it } from 'vitest'

import type { MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import type { SignificanceSignal } from '../run/significanceChangeMatcher'
import { describeSignificanceSignal, describeSignificanceSignals } from './significanceSignalText'

const vocabulary = (overrides: Partial<MarketAnalysisReadableNames> = {}): MarketAnalysisReadableNames => ({
  domain: {}, metric: {}, subject: {}, eventName: {}, lifecycleState: {},
  positioningState: {}, fearGreedBand: {}, comparability: {}, caveat: {}, term: {},
  ...overrides
})

const signal = (overrides: Partial<SignificanceSignal> = {}): SignificanceSignal => ({
  kind: 'actual-changed', eventKey: 'US.CPI.RELEASE.2026-M09', titleKey: 'cpi', metric: 'actual', importance: 'high',
  previousValue: '3.1%', value: '3.2%', ...overrides
})

const names = vocabulary({
  eventName: { cpi: '消费者物价指数（CPI）' },
  metric: { actual: '实际值', consensus: '市场预期值', 'event-name': '事件名' }
})

describe('significance signal text (platform renderer)', () => {
  it('renders a change with the injected event and metric names, not machine ids', () => {
    const text = describeSignificanceSignal(signal(), names)
    expect(text).toContain('消费者物价指数（CPI）')
    expect(text).toContain('实际值')
    expect(text).toContain('3.1%')
    expect(text).toContain('3.2%')
    for (const raw of ['cpi', 'actual-changed', 'US.CPI.RELEASE.2026-M09', 'consensus']) expect(text).not.toContain(raw)
  })

  it('renders provider surprise with both actual and expected values', () => {
    const text = describeSignificanceSignal(signal({
      kind: 'provider-surprise', titleKey: 'cpi', value: '5.0%', previousValue: null, expectedValue: '4.4%'
    }), names)
    expect(text).toContain('实际值 5.0%')
    expect(text).toContain('市场预期 4.4%')
    expect(text).toContain('来源未验证')
  })

  it('falls back to the identifier when the injected vocabulary has no name', () => {
    expect(describeSignificanceSignal(signal({ titleKey: 'brand-new-indicator' }), names)).toContain('brand-new-indicator')
  })

  it('maps the list in order', () => {
    const list = [signal(), signal({ kind: 'previous-revised', metric: 'previous' })]
    expect(describeSignificanceSignals(list, names))
      .toEqual(list.map(item => describeSignificanceSignal(item, names)))
    expect(describeSignificanceSignals([], names)).toEqual([])
  })
})
