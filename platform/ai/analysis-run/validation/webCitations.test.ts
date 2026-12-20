import { describe, expect, it } from 'vitest'

import { numbersInText, webCitationDefects, webCitationRules, type WebCitation } from './webCitations'

/**
 * 联网数字进正文的四条拒收（Chief 2026-12-08 转派，口径 `8a75e4a`）。
 * 四条各自能红；不做句式判断，只比事实。
 */
const citation = (overrides: Partial<WebCitation> = {}): WebCitation => ({
  sourceName: '[secret] 官方发布页',
  url: 'https://www.bls.gov/news.release/cpi.nr0.htm',
  fetchedAt: '2026-12-08T22:10:00.000Z',
  excerpt: 'The Consumer Price Index rose 3.2 percent; consensus was 3.1 percent.',
  metric: 'cpi-12-month-percent',
  values: [3.2],
  ...overrides
})

const platform = (entries: Record<string, readonly number[]>) => new Map(Object.entries(entries))

describe('联网数字进正文', () => {
  it('① 平台有该项、正文引用 web 的另一个值 → 拒（平台优先）', () => {
    const defects = webCitationDefects({
      citations: [citation({ values: [3.2] })],
      snapshotValues: platform({ 'cpi-12-month-percent': [3.1] }),
      sentences: ['CPI 年率 3.2%（[secret] 官方发布页，取回 2026-12-08T22:10:00.000Z）。']
    })
    expect(defects.map(defect => defect.code)).toContain(webCitationRules.platformPreferred)
  })

  it('② 同句缺来源名或取回时刻 → 拒', () => {
    const missingSource = webCitationDefects({
      citations: [citation({ metric: undefined })],
      snapshotValues: platform({}),
      sentences: ['CPI 年率 3.2%，比预期高。']
    })
    expect(missingSource.map(defect => defect.code)).toContain(webCitationRules.missingSource)
    // 带了来源名但没时刻，同样拒。
    const missingTime = webCitationDefects({
      citations: [citation({ metric: undefined })],
      snapshotValues: platform({}),
      sentences: ['CPI 年率 3.2%（[secret] 官方发布页）。']
    })
    expect(missingTime.map(defect => defect.code)).toContain(webCitationRules.missingSource)
  })

  it('③ 平台整项缺失、页面确有该值、同句带来源与时刻 → 过', () => {
    const defects = webCitationDefects({
      citations: [citation({ metric: undefined })],
      snapshotValues: platform({}),
      sentences: ['CPI 年率 3.2%，外部口径（[secret] 官方发布页，取回 2026-12-08T22:10:00.000Z）。']
    })
    expect(defects).toEqual([])
  })

  it('④ 页面里没有那个值 → 拒（页面正文是唯一依据）', () => {
    const defects = webCitationDefects({
      citations: [citation({ values: [4.2], metric: undefined })],
      snapshotValues: platform({}),
      sentences: ['CPI 年率 4.2%，外部口径（[secret] 官方发布页，取回 2026-12-08T22:10:00.000Z）。']
    })
    expect(defects.map(defect => defect.code)).toContain(webCitationRules.notOnPage)
  })

  it('⑤ 派生量（利差 / 合成隐含变动）不许用 web 值算 → 拒', () => {
    const defects = webCitationDefects({
      citations: [
        citation({ metric: 'us-10y-2y-term-spread', values: [22], excerpt: 'the spread was 22 bp' }),
        citation({ metric: 'policy-expectation-change-24h', values: [9], excerpt: 'implied change 9 bp' })
      ],
      snapshotValues: platform({}),
      sentences: []
    })
    const codes = defects.map(defect => defect.code)
    expect(codes.filter(code => code === webCitationRules.derived)).toHaveLength(2)
  })

  it('抽数只认页面里真实出现的数（负号与小数都在）', () => {
    expect(numbersInText('trade balance -29.4 vs -119.3 (consensus), previous -105.0')).toEqual([-29.4, -119.3, -105])
  })
})
