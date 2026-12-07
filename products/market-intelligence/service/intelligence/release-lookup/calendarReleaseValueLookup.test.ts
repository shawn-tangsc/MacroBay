import { describe, expect, it, vi } from 'vitest'

import {
  createCalendarReleaseValueLookup,
  periodStatedIn,
  releaseValueSearchKeyword,
  statedMeasureValue
} from './calendarReleaseValueLookup'
import type { ReleaseValueExpectation } from './releaseValueEvidence'

const expectation: ReleaseValueExpectation = {
  country: 'US',
  metricKey: 'US.CORE_PCE.SA.YOY',
  metricName: '核心 PCE 年率',
  period: '2026-10',
  releaseDate: '2026-11-25',
  measure: 'actual'
}

const now = () => '2026-12-07T11:00:00.000Z'

const hit = (overrides: Readonly<{ url?: string; content?: string }> = {}) => ({
  url: overrides.url ?? 'https://www.bea.gov/news/2026/core-pce-october',
  content: overrides.content
    ?? '美国 2026-10 核心 PCE 年率 公布值 3.3%，高于市场预期 3.2%，前值 3.1%。'
})

function lookup(results: readonly Readonly<{ url: string; content: string }>[], overrides: Readonly<{
  enabled?: boolean
  withSearch?: boolean
  throwOnSearch?: boolean
}> = {}) {
  const searchWeb = vi.fn(async () => ({ results }))
  const service = createCalendarReleaseValueLookup({
    ...(overrides.withSearch === false ? {} : { searchWeb }),
    ...(overrides.enabled === undefined ? {} : { enabled: async () => overrides.enabled! }),
    now
  })
  return { service, searchWeb }
}

describe('calendarReleaseValueLookup', () => {
  it('returns an evidence record with the value, the url, the domain and the snippet', async () => {
    const { service, searchWeb } = lookup([hit()])
    const result = await service(expectation)

    expect(searchWeb).toHaveBeenCalledTimes(1)
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence).toMatchObject({
      value: '3.3%', url: 'https://www.bea.gov/news/2026/core-pce-october',
      domain: 'www.bea.gov', fetchedAt: '2026-12-07T11:00:00.000Z', period: '2026-10'
    })
    expect(result.evidence.snippet).toContain('3.3%')
    expect(result.evidence.snippet.length).toBeLessThanOrEqual(280)
  })

  it('builds one deterministic query from the metric, period, date and measure', () => {
    expect(releaseValueSearchKeyword(expectation))
      .toBe('US 核心 PCE 年率 2026-10 2026-11-25 actual')
    // 没有指标名时退回指标码：不猜、不空。
    expect(releaseValueSearchKeyword({ ...expectation, metricName: undefined }))
      .toBe('US US.CORE_PCE.SA.YOY 2026-10 2026-11-25 actual')
  })

  it('answers unavailable — never a zero — when nothing on the page states the value', async () => {
    const { service } = lookup([hit({ content: '美国 2026-10 核心 PCE 年率高于预期，价格黏性仍在。' })])
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })

  it('refuses a page that states a value for another period', async () => {
    /* 上一期的数也合法、也印在同一页——这正是最容易拿错的那一种。 */
    const { service } = lookup([hit({ content: '美国 2026-09 核心 PCE 年率 公布值 3.1%。' })])
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })

  it('refuses a page that never says which period it is reporting', async () => {
    const { service } = lookup([hit({ content: '核心 PCE 年率 公布值 3.3%，高于市场预期 3.2%。' })])
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })

  it('does not choose between two sources that give two numbers', async () => {
    const { service } = lookup([
      hit(),
      hit({ url: 'https://www.reuters.com/markets/us/core-pce-2026-11-25', content: '美国 2026-10 核心 PCE 年率 公布值 3.4%。' })
    ])
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'conflicting-sources' })
  })

  it('prefers the official host when two sources agree', async () => {
    const { service } = lookup([
      hit({ url: 'https://www.reuters.com/markets/us/core-pce-2026-11-25' }),
      hit()
    ])
    const result = await service(expectation)
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence.domain).toBe('www.bea.gov')
  })

  it('sends nothing when the capability is off, and says so', async () => {
    const { service, searchWeb } = lookup([hit()], { enabled: false })
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'not-enabled' })
    expect(searchWeb).not.toHaveBeenCalled()
  })

  it('separates "search itself failed" from "nothing found"', async () => {
    const searchWeb = vi.fn(async () => { throw new Error('upstream 502') })
    const service = createCalendarReleaseValueLookup({ searchWeb, now })
    expect(await service(expectation)).toEqual({ state: 'unavailable', reason: 'search-error' })

    const none = createCalendarReleaseValueLookup({ now })
    expect(await none(expectation)).toEqual({ state: 'unavailable', reason: 'not-enabled' })
  })

  it('finds the previous value measure when that is what is missing', async () => {
    const { service } = lookup([hit({ content: '美国 2026-10 核心 PCE 年率：前值 3.1%，预期 3.2%。' })])
    const result = await service({ ...expectation, measure: 'previous' })
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence.value).toBe('3.1%')
  })
})

describe('periodStatedIn', () => {
  it('reads the four spellings a page may use, and refuses to guess the year', () => {
    expect(periodStatedIn('2026-10 的数据', '2026-11-25')).toBe('2026-10')
    expect(periodStatedIn('2026年10月的数据', '2026-11-25')).toBe('2026-10')
    expect(periodStatedIn('October 2026 reading', '2026-11-25')).toBe('2026-10')
    // 只写「10 月」时用发布日的年份补，补完仍要与要查的期次相等。
    expect(periodStatedIn('10 月核心 PCE', '2026-11-25')).toBe('2026-10')
    expect(periodStatedIn('没有任何月份', '2026-11-25')).toBeUndefined()
  })
})

describe('statedMeasureValue', () => {
  it('only reads a number that the page ties to the measure word', () => {
    expect(statedMeasureValue('实际值 3.3%', 'actual')).toBe('3.3%')
    expect(statedMeasureValue('公布值：+317,000', 'actual')).toBe('+317,000')
    expect(statedMeasureValue('前值 3.1%', 'actual')).toBeUndefined()
  })
})
