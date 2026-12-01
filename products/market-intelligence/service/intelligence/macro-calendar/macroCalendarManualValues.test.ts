import { describe, expect, it } from 'vitest'

import { assessMarketCalendarSurprise, toCalendarSurpriseView } from '../../../contracts/macro/marketCalendarSurprise'
import { calendarValueKey, resolveCalendarManualValues } from './macroCalendarManualValues'

const asOf = '2026-12-10T00:00:00.000Z'
const writtenAt = '2026-12-09T20:00:00.000Z'
const actual = { displayValue: '3.1%', numericValue: 3.1, unit: 'percent' }

describe('resolving what the reader entered against what the source said', () => {
  it('returns the source values untouched when there is no override, and no attribution at all', () => {
    const resolved = resolveCalendarManualValues({ actual, consensus: null, asOf })

    expect(resolved.actual).toBe(actual)
    expect(resolved.consensus).toBeNull()
    // No override means no gap statement from here: the caller keeps whatever it already shows.
    expect(resolved.surprise).toBeUndefined()
    expect(resolved.valueSources).toBeUndefined()
  })

  it('puts the reader value in the same field and records who supplied each side', () => {
    const resolved = resolveCalendarManualValues({
      actual, consensus: null, asOf,
      override: { actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, updatedAt: writtenAt }
    })

    expect(resolved.actual).toEqual({ displayValue: '3.5%' })
    expect(resolved.consensus).toEqual({ displayValue: '3.4%' })
    expect(resolved.valueSources).toEqual({ actual: 'manual', consensus: 'manual', updatedAt: writtenAt })
    expect(resolved.surprise).toBe('beat')
  })

  it('keeps the source side attributed to the source when the reader filled only the other one', () => {
    const resolved = resolveCalendarManualValues({ actual, consensus: null, asOf, override: { consensus: { displayValue: '3.4%' }, updatedAt: writtenAt } })

    expect(resolved.actual).toBe(actual)
    expect(resolved.valueSources).toEqual({ actual: 'source', consensus: 'manual', updatedAt: writtenAt })
    expect(resolved.surprise).toBe('miss')
  })

  it('ignores an override written after the instant being queried', () => {
    const resolved = resolveCalendarManualValues({ actual, consensus: null, asOf: '2026-12-09T19:30:00.000Z', override: { actual: { displayValue: '3.5%' }, updatedAt: writtenAt } })

    expect(resolved.actual).toBe(actual)
    expect(resolved.valueSources).toBeUndefined()
  })

  it('computes the gap with the one shared assessment, for every comparable shape', () => {
    for (const [manualActual, manualConsensus] of [['3.5%', '3.4%'], ['2.9%', '3.4%'], ['3.4%', '3.4%'], ['3.5%', '3.4']]) {
      const resolved = resolveCalendarManualValues({
        actual, consensus: null, asOf,
        override: { actual: { displayValue: manualActual }, consensus: { displayValue: manualConsensus }, updatedAt: writtenAt }
      })
      expect(resolved.surprise, `${manualActual} vs ${manualConsensus}`)
        .toBe(toCalendarSurpriseView(assessMarketCalendarSurprise({ displayValue: manualActual }, { displayValue: manualConsensus })))
    }
  })

  it('says "no expectation" when the reader pressed save without typing a value', () => {
    const resolved = resolveCalendarManualValues({ actual, consensus: null, asOf, override: { actual: { displayValue: '  ' }, updatedAt: writtenAt } })

    expect(resolved.actual).toBe(actual)
    expect(resolved.consensus).toBeNull()
    expect(resolved.surprise).toBe('consensus-unavailable')
  })
})

describe('the key a reader\'s note is stored under', () => {
  it('is the value identity, so the same period keeps one note across feeds and languages', () => {
    // 换源、换描述符、切界面语言、重排期都不改这三段 —— 读者填的是「这一期 CPI」，不是某一行。
    expect(calendarValueKey({ countryCode: 'US', metricKey: 'CPI', periodKey: '2026-M09' })).toBe('US|CPI|2026-M09')
    expect(calendarValueKey({ countryCode: 'USA', metricKey: 'CPI', periodKey: '2026-M09' })).toBe('US|CPI|2026-M09')
    expect(calendarValueKey({ countryCode: 'us', metricKey: 'CPI', periodKey: '2026-M09' })).toBe('US|CPI|2026-M09')
  })

  it('has no key at all when one of the three is missing, so nothing is guessed', () => {
    for (const input of [
      {}, { countryCode: 'US' }, { countryCode: 'US', metricKey: 'CPI' },
      { countryCode: '', metricKey: 'CPI', periodKey: '2026-M09' },
      { countryCode: 'US', metricKey: '  ', periodKey: '2026-M09' },
      { countryCode: 'US', metricKey: 'CPI', periodKey: 'x'.repeat(65) }
    ]) {
      expect(calendarValueKey(input), JSON.stringify(input)).toBeUndefined()
    }
  })

  it('never carries a separator into a segment, so a key cannot be mistaken for another', () => {
    expect(calendarValueKey({ countryCode: 'US', metricKey: 'C|PI', periodKey: '2026-M09' })).toBeUndefined()
  })
})
