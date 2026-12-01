import { describe, expect, it } from 'vitest'

import { calendarValueKey } from '../macroCalendarManualValues'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { projectStandardValues } from './marketCalendarStandardProjection'

/**
 * 读者自己填的数在**市场观测投影**那一处生效（技术方案 v2 §4）。
 *
 * 键是值身份三段组，所以换源、换描述符、切界面语言、重排期之后同一条覆盖仍然生效——
 * 这是 v1（用 `observationKey`）会静默失联的那一条。
 */
const asOf = '2026-11-28T06:00:00.000Z'
const writtenAt = '2026-11-28T04:10:00.000Z'

function event(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '00000000-0000-4000-8000-0000000000a1',
    title: '美国 核心 CPI 年率', countryCode: 'US', eventType: 'economic-indicator', importance: 'high',
    scheduledAt: '2026-10-15T12:30:00.000Z', consensus: null, providerPrevious: { displayValue: '3.0%' },
    providerActual: { displayValue: '3.1%' }, source: 'Narwhal', sourceObservedAt: asOf,
    coverage: 'observed-unverified', eventNameKey: 'CORE_CPI', periodKey: '2026-M09',
    observationKey: JSON.stringify(['narwhal', 'narwhal-economic-indicator', 'zh', '["US|CORE_CPI|2026-M09",1]']),
    ...overrides
  }
}

const identity = { countryCode: 'USA', metricKey: 'CORE_CPI', periodKey: '2026-M09' }
const standard = (manual: boolean) => (manual
  ? { providerActual: { displayValue: '3.1%' }, providerPrevious: { displayValue: '3.0%' }, consensus: null, sourceObservedAt: asOf, valueSourceProviders: ['narwhal'] }
  : { providerActual: { displayValue: '3.1%' }, providerPrevious: { displayValue: '3.0%' }, consensus: null, sourceObservedAt: asOf, valueSourceProviders: ['narwhal'] })

function overridesOf(rows: readonly { key: string; actual?: string; consensus?: string }[]) {
  const view = new Map(rows.map(row => [row.key, {
    ...(row.actual === undefined ? {} : { actual: { displayValue: row.actual } }),
    ...(row.consensus === undefined ? {} : { consensus: { displayValue: row.consensus } }),
    updatedAt: writtenAt
  }]))
  return { get: (key: string) => view.get(key), refresh: async () => true, apply: () => undefined, remove: () => undefined }
}

describe('the reader\'s own values on the market projection', () => {
  it('wins over the standard row and says which side is the reader\'s', () => {
    const projected = projectStandardValues({
      event: event(), identity, lookup: () => standard(true), manual: { overrides: overridesOf([{ key: 'US|CORE_CPI|2026-M09', actual: '3.5%', consensus: '3.4%' }]), asOf }
    })

    expect(projected.providerActual).toEqual({ displayValue: '3.5%' })
    expect(projected.consensus).toEqual({ displayValue: '3.4%' })
    expect(projected.valueSources).toEqual({ actual: 'manual', consensus: 'manual', updatedAt: writtenAt })
    // 没有第二份人工数：生效值就在原来那两个字段里。
    expect(JSON.stringify(projected)).not.toMatch(/manualActual|manualConsensus/)
  })

  it('finds the same note after the feed, the descriptor or the interface language changed', () => {
    // 同一期次、换了源与语言：三段组没变，所以覆盖照样命中（这正是 v1 会失败的那条）。
    const overrides = overridesOf([{ key: 'US|CORE_CPI|2026-M09', actual: '3.5%' }])
    const narwhal = projectStandardValues({ event: event(), identity, lookup: () => standard(true), manual: { overrides, asOf } })
    const zeroXRouter = projectStandardValues({
      event: event({ source: '0xRouter', observationKey: JSON.stringify(['0xrouter', 'x', 'en', '["US|CORE_CPI|2026-M09",7]']) }),
      identity, lookup: () => standard(true), manual: { overrides, asOf }
    })

    expect(narwhal.valueSources?.actual).toBe('manual')
    expect(zeroXRouter.valueSources?.actual).toBe('manual')
    // 语言只影响页面的 locale（不在事件上），这里用标题差异代表另一种语言，身份不变。
    const english = projectStandardValues({ event: event({ title: 'US Core CPI YoY' }), identity, lookup: () => standard(true), manual: { overrides, asOf } })
    expect(english.valueSources?.actual).toBe('manual')
  })

  it('ignores a note stored under the observation key, so two keys cannot both live', () => {
    const projected = projectStandardValues({
      event: event(), identity, lookup: () => standard(true),
      manual: { overrides: overridesOf([{ key: event().observationKey!, actual: '3.5%' }]), asOf }
    })

    expect(projected.providerActual).toEqual({ displayValue: '3.1%' })
    expect(projected).not.toHaveProperty('valueSources')
  })

  it('ignores a note written after the instant being read', () => {
    const projected = projectStandardValues({
      event: event(), identity, lookup: () => standard(true),
      manual: { overrides: overridesOf([{ key: 'US|CORE_CPI|2026-M09', actual: '3.5%' }]), asOf: '2026-11-28T03:00:00.000Z' }
    })

    expect(projected.providerActual).toEqual({ displayValue: '3.1%' })
    expect(projected).not.toHaveProperty('valueSources')
  })

  it('leaves a row without an identity untouched, so no key is ever guessed', () => {
    const projected = projectStandardValues({ event: event({ eventNameKey: undefined, periodKey: undefined }), identity: undefined, lookup: () => standard(true) })

    expect(projected).toEqual(event({ eventNameKey: undefined, periodKey: undefined }))
    expect(calendarValueKey({ countryCode: 'US' })).toBeUndefined()
  })

  it('keeps the page row byte-identical when nobody entered anything', () => {
    const projected = projectStandardValues({ event: event(), identity, lookup: () => standard(true), manual: { overrides: overridesOf([]), asOf } })

    expect(projected).not.toHaveProperty('valueSources')
    expect(projected.providerActual).toEqual({ displayValue: '3.1%' })
  })
})
