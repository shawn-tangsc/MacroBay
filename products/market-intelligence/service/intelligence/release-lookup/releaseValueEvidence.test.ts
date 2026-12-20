import { describe, expect, it } from 'vitest'

import {
  domainOfUrl,
  releaseValueSnippetLimit,
  validateReleaseValueEvidence,
  type ReleaseValueExpectation
} from '@capabilities/event-watch'

const expectation: ReleaseValueExpectation = {
  country: 'US',
  metricKey: 'US.CORE_PCE.SA.YOY',
  metricName: '核心 PCE 年率',
  period: '2026-10',
  releaseDate: '2026-11-25',
  measure: 'actual'
}

const fetchedAt = '2026-12-07T11:00:00.000Z'

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    value: '3.3%',
    unit: 'percent',
    url: 'https://www.bea.gov/data/personal-consumption-expenditures-price-index',
    fetchedAt,
    snippet: '美国 10 月核心 PCE 年率 3.3%，高于预期 3.2%。',
    period: '2026-10',
    metricKey: 'US.CORE_PCE.SA.YOY',
    ...overrides
  }
}

describe('validateReleaseValueEvidence', () => {
  it('accepts a candidate that carries the value, the url, the snippet and the period', () => {
    const result = validateReleaseValueEvidence(candidate(), expectation)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.evidence.domain).toBe('www.bea.gov')
    expect(result.evidence.value).toBe('3.3%')
  })

  it('refuses a candidate without a usable url, because a number nobody can check is not evidence', () => {
    expect(validateReleaseValueEvidence(candidate({ url: '' }), expectation))
      .toEqual({ ok: false, reason: 'url-invalid' })
    expect(validateReleaseValueEvidence(candidate({ url: 'not a url' }), expectation))
      .toEqual({ ok: false, reason: 'url-invalid' })
    // 非 http(s) 也不算：`javascript:` / `file:` 不是读者能打开的出处。
    expect(validateReleaseValueEvidence(candidate({ url: 'file:///etc/passwd' }), expectation))
      .toEqual({ ok: false, reason: 'url-invalid' })
    expect(validateReleaseValueEvidence(candidate({ url: undefined }), expectation))
      .toEqual({ ok: false, reason: 'url-invalid' })
  })

  it('refuses a snippet that does not literally contain the value', () => {
    /* 片段里没有这个数 = 这个数是我们猜的。差一位也算没出处。 */
    expect(validateReleaseValueEvidence(
      candidate({ snippet: '美国 10 月核心 PCE 年率高于预期，价格黏性仍在。' }), expectation))
      .toEqual({ ok: false, reason: 'snippet-mismatch' })
    expect(validateReleaseValueEvidence(
      candidate({ snippet: '美国 10 月核心 PCE 年率 3.4%，高于预期 3.2%。' }), expectation))
      .toEqual({ ok: false, reason: 'snippet-mismatch' })
  })

  it('refuses a different period or a different metric instead of letting it stand in', () => {
    /* 拿上一期的数顶替是这条路上最容易犯、也最难看出来的错：两个数字都合法，期次不对。 */
    expect(validateReleaseValueEvidence(candidate({ period: '2026-09' }), expectation))
      .toEqual({ ok: false, reason: 'period-mismatch' })
    expect(validateReleaseValueEvidence(candidate({ metricKey: 'US.PCE.SA.YOY' }), expectation))
      .toEqual({ ok: false, reason: 'metric-mismatch' })
  })

  it('answers "unavailable" for an empty or non-object candidate instead of zero', () => {
    for (const empty of [undefined, null, '', 0, [], {}]) {
      const result = validateReleaseValueEvidence(empty, expectation)
      expect(result.ok).toBe(false)
      if (result.ok) continue
      // 空值绝不解释成 0：读者看到的「0.0%」是一个假读数。
      expect(['not-found', 'value-missing']).toContain(result.reason)
    }
  })

  it('refuses a value that is present but empty, and a snippet over the write-back limit', () => {
    expect(validateReleaseValueEvidence(candidate({ value: '   ' }), expectation))
      .toEqual({ ok: false, reason: 'value-missing' })
    const long = `美国 10 月核心 PCE 年率 3.3%，${'补充说明'.repeat(80)}`
    expect(long.length).toBeGreaterThan(releaseValueSnippetLimit)
    expect(validateReleaseValueEvidence(candidate({ snippet: long }), expectation))
      .toEqual({ ok: false, reason: 'snippet-too-long' })
  })

  it('requires a canonical fetch time, because the write-back column stores one', () => {
    expect(validateReleaseValueEvidence(candidate({ fetchedAt: '2026-12-07' }), expectation))
      .toEqual({ ok: false, reason: 'fetched-at-invalid' })
    expect(validateReleaseValueEvidence(candidate({ fetchedAt: '2026-12-07T11:00:00Z' }), expectation))
      .toEqual({ ok: false, reason: 'fetched-at-invalid' })
  })

  it('matches the value inside a snippet that writes the number with a thousands separator', () => {
    /* 计数类指标原文常写 `317,000`，值本身可能写作 `317K`：同一个数的两种写法都要认。 */
    const payroll: ReleaseValueExpectation = { ...expectation, metricKey: 'US.NONFARM.SA.CHANGE', period: '2026-11' }
    const result = validateReleaseValueEvidence({
      value: '317,000', url: 'https://www.bls.gov/news.release/empsit.nr0.htm', fetchedAt,
      snippet: '11 月非农就业人数增加 317,000。', period: '2026-11', metricKey: 'US.NONFARM.SA.CHANGE'
    }, payroll)
    expect(result.ok).toBe(true)
  })
})

describe('domainOfUrl', () => {
  it('derives the domain from the url and refuses anything that is not an http link', () => {
    expect(domainOfUrl('https://www.bea.gov/x')).toBe('www.bea.gov')
    expect(domainOfUrl('http://BEA.GOV/x')).toBe('bea.gov')
    expect(domainOfUrl('mailto:a@b.c')).toBeUndefined()
    expect(domainOfUrl('')).toBeUndefined()
  })
})
