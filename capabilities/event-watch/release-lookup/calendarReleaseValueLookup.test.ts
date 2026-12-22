import { describe, expect, it, vi } from 'vitest'

import {
  createCalendarReleaseValueLookup,
  periodStatedIn,
  periodStatedForValue,
  englishMonthYearOf, prioritizeByStatedPeriod, releaseValueSearchKeyword,
  statedMeasureValue
} from '@capabilities/event-watch'
import type { ReleaseValueExpectation } from '@capabilities/event-watch'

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

  it('检索词带两种期次写法 + release + 测度词 + 行情日历（只写 ISO 期次时命中全是历史页）', () => {
    expect(releaseValueSearchKeyword(expectation))
      .toBe('US 核心 PCE 年率 2026-10 October 2026 2026-11-25 release actual economic calendar forecast year-over-year YoY annual')
    // 没有指标名时退回指标码：不猜、不空。
    expect(releaseValueSearchKeyword({ ...expectation, metricName: undefined }))
      .toBe('US US.CORE_PCE.SA.YOY 2026-10 October 2026 2026-11-25 release actual economic calendar forecast year-over-year YoY annual')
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

  it('季度期次：检索词与排序都认 Q3 2026 写法', () => {
    const quarter = { ...expectation, period: '2026-Q3' }
    expect(releaseValueSearchKeyword(quarter)).toContain('Q3 2026')
    const ordered = prioritizeByStatedPeriod([
      { url: 'https://example.com/hist', content: '历史汇总页，没有期次' },
      { url: 'https://example.com/q3', content: 'US Gross Domestic Product Q3 2026: actual 4.3%' }
    ], '2026-Q3')
    expect(ordered[0]!.url).toBe('https://example.com/q3')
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

  it('reads quarterly periods as 2026-Q3 (Q3 2026 / 2026-Q3 / third quarter 2026)', () => {
    expect(periodStatedIn('US GDP Q3 2026 reading', '2026-12-23')).toBe('2026-Q3')
    expect(periodStatedIn('2026-Q3 GDP', '2026-12-23')).toBe('2026-Q3')
    expect(periodStatedIn('third quarter 2026 GDP', '2026-12-23')).toBe('2026-Q3')
    expect(periodStatedIn('2026年第三季度 GDP', '2026-12-23')).toBe('2026-Q3')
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
 * 期次读在**数值旁边**（2026-12-14 真机排查，检索侧 0 命中就是这两处）。
 *
 * 旧读法取「全文第一个期次」，于是：
 * - 数据商页把发布时刻写在最前面（`Planned 2026-12-10`），第一个匹配到的是**发布月**，
 *   而数据期次是 `November 2026`——页面明明写着 `Actual 2.9%`，却被判 `period-mismatch`；
 * - 周度/日度发布的期次是**一整天**，原文写 `2026-12-11` 也只读得出 `2026-12`，
 *   与期望的 `2026-12-11` 永远不相等。
 */
describe('期次读在数值旁边', () => {
  /** 真机原文（Tavily 返回的 fxmacrodata 页摘要，逐字）。 */
  const fxmacro = 'All pages en Home / Inflation / US inflation rate / Core CPI / Planned 2026-12-10 08:30'
    + ' America/New_York United States release article # US Core CPI inflation: 2.9% (November 2026)'
    + ' US Core CPI inflation was 2.9% year on year for November 2026. The previous reading was 2.6%.'
    + ' Latest Core CPI inflation and release calendar API reference Release calendar Actual 2.9% Pl'

  it('发布时刻写在最前面时，不许把发布月当数据期次', () => {
    expect(periodStatedForValue(fxmacro, '2.9%', '2026-12-10', '2026-11')).toBe('2026-11')
    // 同一段文字，「全文第一个期次」读到的是发布日：这就是那条被判 period-mismatch 的路径。
    expect(periodStatedIn(fxmacro, '2026-12-10')).toBe('2026-12-10')
  })

  it('整段只写了发布日时，读不出要查的那一期（不替它改写成 2026-11，照旧判 period-mismatch）', () => {
    expect(periodStatedForValue('Planned 2026-12-10 08:30 Actual 2.9%', '2.9%', '2026-12-10', '2026-11'))
      .not.toBe('2026-11')
  })

  it('周度/日度发布：期次是一整天，原文写 2026-12-11 就按整天读', () => {
    const rig = 'Baker Hughes: week ending 2026-12-11. US oil rigs actual 472, total rigs 608.'
    expect(periodStatedForValue(rig, '472', '2026-12-11', '2026-12-11')).toBe('2026-12-11')
  })

  it('同一句用英文写整天（December 11, 2026）也认', () => {
    expect(periodStatedForValue('Week ending December 11, 2026: US oil rigs actual 472.', '472', '2026-12-11', '2026-12-11'))
      .toBe('2026-12-11')
  })

  it('英文月份缩写（Dec 11 2026）也是同一天的写法', () => {
    // 真机原文（energyexch 的 Baker Hughes Oil Rig Count 页摘要，逐字）：
    //   Latest  Dec 11 2026, 1:00pm  Actual  472  Upcoming  Dec 18 2026, 1:00pm
    expect(periodStatedForValue('Latest Dec 11 2026, 1:00pm Actual 472 Upcoming Dec 18 2026', '472', '2026-12-11', '2026-12-11'))
      .toBe('2026-12-11')
  })

  it('英文「日在前」写法（11 December 2026）也是同一天', () => {
    // 真机原文（broker-radar 页正文，逐字）：Release date Friday, 11 December 2026 … Actual 472
    const body = 'Release date Friday, 11 December 2026 Time 18:00 UTC ## The figures Actual 472 Above forecast Forecast 471 Previous 470'
    expect(periodStatedForValue(body, '472', '2026-12-11', '2026-12-11')).toBe('2026-12-11')
  })

  it('整天期次不许被「只写了月份」满足', () => {
    expect(periodStatedForValue('December 2026: oil rigs actual 472', '472', '2026-12-11', '2026-12-11'))
      .toBeUndefined()
  })

  it('整条 lookup：真机那页现在读得出 2.9%（原来被判 period-mismatch）', async () => {
    const { service, searchWeb } = lookup([{ url: 'https://fxmacrodata.com/usd/inflation/core-cpi/releases/x', content: fxmacro }])
    const result = await service({ ...expectation, metricKey: 'US.CORE_CPI.NSA.YOY', period: '2026-11', releaseDate: '2026-12-10' })

    expect(searchWeb).toHaveBeenCalledTimes(1)
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence).toMatchObject({ value: '2.9%', period: '2026-11', domain: 'fxmacrodata.com' })
  })

  it('期望月份时只认月份提及：发布日（December 23, 2026）不许抢走 2026-11', () => {
    const page = 'US Personal Income November 2026 Forecast 0.4% Release December 23, 2026'
    expect(periodStatedForValue(page, '0.4%', '2026-12-23', '2026-11')).toBe('2026-11')
  })

  it('季度期次读在数值旁边（Q3 2026），发布日不算数据期次', () => {
    const page = 'Release date December 23, 2026. US GDP annualized QoQ forecast 4.3% for Q3 2026.'
    expect(periodStatedForValue(page, '4.3%', '2026-12-23', '2026-Q3')).toBe('2026-Q3')
  })

  it('整条 lookup：季度期次（2026-Q3）页面上的预期值读得出来', async () => {
    const { service } = lookup([{
      url: 'https://www.openmarket.com/gdp-q3-2026',
      content: 'US Gross Domestic Product (GDP), Q3 2026. Forecast 4.3%, previous 3.4%. Release date December 23, 2026.'
    }])
    const result = await service({
      ...expectation, metricKey: 'US.GDP.SA.ANNUALIZED_QOQ', metricName: 'GDP 年化季率',
      period: '2026-Q3', releaseDate: '2026-12-23', measure: 'consensus'
    })
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence).toMatchObject({ value: '4.3%', period: '2026-Q3' })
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

/**
 * 测度对齐（用户 2026-12-11）：要年率、回来的页面标题写着 October 2026 却讲月率 0.4%。
 * 期次对了、测度不对——这类数取它就是把月率写成年率。
 */
describe('年率与月率不许混用', () => {
  const yoyExpectation = { ...expectation, metricKey: 'US.CORE_CPI.NSA.YOY' }

  function lookupWith(results: readonly Readonly<{ url: string; content: string }>[]) {
    return createCalendarReleaseValueLookup({ searchWeb: async () => ({ results }), now })
  }

  it('只有月率的页面 → 不落值（判 unavailable，不许把 0.4% 当年率）', async () => {
    const result = await lookupWith([{
      url: 'https://example.com/cpi-oct-2026',
      // 片段里带着测度词（actual: 0.4%）与期次，只有「月率」这一种口径——不按测度对齐就会把它当年率。
      content: '2026-10 US CPI actual: 0.4%, month-over-month. No yearly rate was published.'
    }])(yoyExpectation)
    expect(result.state).toBe('unavailable')
  })

  it('同一页同时写月率与年率 → 取年率那个数', async () => {
    const result = await lookupWith([{
      url: 'https://www.bls.gov/cpi/oct-2026',
      content: '美国 2026-10 核心 CPI：同比 3.3%（year-over-year），环比 0.3%（month-over-month），实际值 3.3%。'
    }])(yoyExpectation)
    expect(result.state).toBe('found')
    if (result.state === 'found') expect(result.evidence.value).toBe('3.3%')
  })

  it('检索词里带年率/月率的英文说法（把口径词去掉即红）', () => {
    const yoy = releaseValueSearchKeyword(yoyExpectation)
    expect(yoy).toContain('year-over-year')
    expect(yoy).toContain('YoY')
    const mom = releaseValueSearchKeyword({ ...expectation, metricKey: 'US.CORE_CPI.SA.MOM' })
    expect(mom).toContain('month-over-month')
    expect(mom).not.toContain('year-over-year')
  })
})

describe('正文那一跳（摘要没有值时再读正文）', () => {
  /**
   * 真响应样本（AI分析 2026-12-14 A 实验，energyexch / broker-radar 那一类数据商日历页）：
   * 摘要只有叙述句「Rig count rose to 472」，而**正文表格**里印着 `Actual 472`。
   * 这一跳只补「摘要抽不出值」的前几条候选；判据仍是同一处（期次、测度、片段含数）。
   */
  const rigExpectation: ReleaseValueExpectation = {
    country: 'US', metricKey: 'evt.oil-rig-count', metricName: 'Oil rig count',
    period: '2026-12-11', releaseDate: '2026-12-11', measure: 'actual'
  }
  const snippetOnlyNarrative = {
    title: 'Baker Hughes rig count', url: 'https://www.energyexch.com/rigs',
    content: 'The US oil rig count rose to 472 this week, from 471.'
  }
  const bodyWithTable = {
    title: 'Baker Hughes rig count', url: 'https://www.energyexch.com/rigs',
    content: 'Release date 2026-12-11\nActual 472\nForecast 469\nPrevious 471'
  }

  it('① 注入 fetchUrls：摘要没值 → 读正文 → found（值/域名/URL 都来自那一次真响应）', async () => {
    const searchWeb = vi.fn(async () => ({ results: [snippetOnlyNarrative] }))
    const fetchUrls = vi.fn(async () => ({ results: [bodyWithTable] }))
    const service = createCalendarReleaseValueLookup({ searchWeb, fetchUrls, now })
    const result = await service(rigExpectation)
    expect(fetchUrls).toHaveBeenCalledTimes(1)
    // 入参形状照平台那一跳：只有 urls 数组。
    expect((fetchUrls.mock.calls[0] as unknown as [Readonly<{ urls: readonly string[] }>])[0])
      .toEqual({ urls: [snippetOnlyNarrative.url] })
    expect(result.state).toBe('found')
    if (result.state !== 'found') return
    expect(result.evidence).toMatchObject({ value: '472', domain: 'www.energyexch.com', url: snippetOnlyNarrative.url })
  })

  it('② 没注入：行为与现在完全一样（0 次抓取，仍按摘要判 not-found）', async () => {
    const searchWeb = vi.fn(async () => ({ results: [snippetOnlyNarrative] }))
    const stage: string[] = []
    const service = createCalendarReleaseValueLookup({ searchWeb, now, log: (line) => { stage.push(line.stage) } })
    const result = await service(rigExpectation)
    expect(result).toEqual({ state: 'unavailable', reason: 'not-found' })
    expect(stage).toEqual(['results-without-value'])
  })

  it('③ 抓取抛错：记一行具名原因，结论仍是这一轮没找到（不判整次失败）', async () => {
    const searchWeb = vi.fn(async () => ({ results: [snippetOnlyNarrative] }))
    const fetchUrls = vi.fn(async () => { throw new Error('extract-upstream-429') })
    const lines: string[] = []
    const service = createCalendarReleaseValueLookup({ searchWeb, fetchUrls, now,
      log: (line) => { lines.push(line.marker) } })
    await expect(service(rigExpectation)).resolves.toEqual({ state: 'unavailable', reason: 'not-found' })
    expect(lines).toContain('macro-calendar.web-backfill.body-fetch-failed')
  })

  it('④ 摘要里已经有值时不再读正文（省一次请求）', async () => {
    const searchWeb = vi.fn(async () => ({ results: [hit()] }))
    const fetchUrls = vi.fn(async () => ({ results: [] }))
    const service = createCalendarReleaseValueLookup({ searchWeb, fetchUrls, now })
    await service(expectation)
    expect(fetchUrls).not.toHaveBeenCalled()
  })

  it('⑤ 正文抽出来的数也要过期次/测度判据（不是「抓到就用」）', async () => {
    const searchWeb = vi.fn(async () => ({ results: [snippetOnlyNarrative] }))
    // 正文说了另一个期次的数：判据不许放松。
    const fetchUrls = vi.fn(async () => ({ results: [{ ...bodyWithTable,
      content: 'Release date 2026-11-07\nActual 468\nForecast 469' }] }))
    const service = createCalendarReleaseValueLookup({ searchWeb, fetchUrls, now })
    expect(await service(rigExpectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })
})
