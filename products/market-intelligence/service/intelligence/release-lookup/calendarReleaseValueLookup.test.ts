import { describe, expect, it, vi } from 'vitest'

import {
  createCalendarReleaseValueLookup,
  periodStatedIn,
  englishMonthYearOf, prioritizeByStatedPeriod, releaseValueSearchKeyword,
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

  it('检索词带两种期次写法 + release + 测度词（2026-12-11：只写 ISO 期次时命中全是历史页）', () => {
    expect(releaseValueSearchKeyword(expectation))
      .toBe('US 核心 PCE 年率 2026-10 October 2026 2026-11-25 release actual')
    // 没有指标名时退回指标码：不猜、不空。
    expect(releaseValueSearchKeyword({ ...expectation, metricName: undefined }))
      .toBe('US US.CORE_PCE.SA.YOY 2026-10 October 2026 2026-11-25 release actual')
    expect(englishMonthYearOf('2026-11')).toBe('November 2026')
    expect(englishMonthYearOf('not-a-period')).toBeUndefined()
  })

  it('排序：标题或摘要点名该期次的结果排前面（不是放宽判据）', () => {
    const ordered = prioritizeByStatedPeriod([
      { url: 'https://example.com/hist', content: '历史汇总页，没有期次' },
      { url: 'https://example.com/period', content: '美国 2026-10 核心 PCE 年率 3.3%' },
      { url: 'https://example.com/en', content: 'Core PCE October 2026: 3.3%' }
    ], '2026-10')
    expect(ordered.map((r) => r.url)).toEqual([
      'https://example.com/period', 'https://example.com/en', 'https://example.com/hist'
    ])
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

/**
 * 「搜不到」要能说清是哪一档（用户 2026-12-11）：26 条 consensus 全是 not-found，
 * 但 `not-found` 这一个词分不出是「没搜到」「搜到了但没有那个数」「数被判据否掉」。
 */
describe('not-found 三档解释', () => {
  function logged(results: readonly Readonly<{ url: string; content: string }>[]) {
    const lines: Array<Record<string, unknown>> = []
    const service = createCalendarReleaseValueLookup({
      searchWeb: async () => ({ results }), now,
      log: (line) => { lines.push(line as unknown as Record<string, unknown>) }
    })
    return { service, lines }
  }

  it('检索一条都没回 → no-results（要改的是检索词）', async () => {
    const { service, lines } = logged([])
    expect((await service(expectation)).state).toBe('unavailable')
    expect(lines[0]).toMatchObject({ marker: 'macro-calendar.web-backfill.search-explain', stage: 'no-results', results: 0, top: [] })
  })

  it('有结果但没有那个测度的数 → results-without-value（要改的是抽取）', async () => {
    const { service, lines } = logged([
      { url: 'https://example.com/a', content: '这是关于核心 PCE 的一篇评论，没有具体数值。' },
      { url: 'https://example.com/b', content: '另一篇评论，同样没有数。' }
    ])
    await service(expectation)
    expect(lines[0]).toMatchObject({ stage: 'results-without-value', results: 2 })
    expect((lines[0] as { top: string[] }).top).toHaveLength(2)
    expect(lines[0]).not.toHaveProperty('rejected')
  })

  it('有数但被判据否掉 → value-rejected-by-rule，并带上是哪条判据', async () => {
    const { service, lines } = logged([{
      url: 'https://www.bea.gov/news/2026/core-pce-october',
      // 期内写了 3.3%，但期次写成 2026-09：期次不符，交给校验判掉。
      content: '美国 2026-09 核心 PCE 年率 公布值 3.3%。'
    }])
    await service(expectation)
    expect(lines[0]).toMatchObject({ stage: 'value-rejected-by-rule', results: 1 })
    expect((lines[0] as { rejected: string[] }).rejected.length).toBeGreaterThan(0)
  })
})
