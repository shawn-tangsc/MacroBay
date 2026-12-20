import { describe, expect, it } from 'vitest'

import { numbersIn } from '@platform/ai/analysis-run/validation/printedNumbers'
import {
  metricDeviationAnalysisShape,
  metricDeviationFailureReasons,
  validateMetricDeviationAnalysis
} from './metricDeviationAnalysisContract'

const fact = {
  actual: '3.3%',
  consensus: '3.2%',
  deviation: '+0.1pp',
  relativeDeviation: '+3.1%'
}

function analysis(overrides: Record<string, unknown> = {}) {
  return {
    summary: '核心年率 3.3%，比预期高 +0.1pp，是这一轮里少见的向上偏离。',
    rates: '对利率路径偏鹰：市场对下一次会议维持高位的定价更难松动。',
    riskAssets: '对风险资产偏空：贴现率预期上修，久期长的资产先受压。',
    ...overrides
  }
}

describe('metricDeviationAnalysisContract', () => {
  it('accepts the three required sections and traces every number to the four facts', () => {
    const result = validateMetricDeviationAnalysis(analysis(), fact)
    expect(result.ok).toBe(true)
  })

  it('rejects any top-level key outside the contract, including a second copy of the numbers', () => {
    /* 契约里不许有数值字段和方向字段：分析里再带一份 actual/direction，就变成两个来源。 */
    const result = validateMetricDeviationAnalysis(analysis({ actual: '3.3%', direction: 'above' }), fact)
    expect(result).toEqual({ ok: false, reason: 'shape-invalid', detail: 'shape:top-level:extra:actual,direction' })
  })

  it('rejects a missing or empty section instead of reading it as "said less"', () => {
    expect(validateMetricDeviationAnalysis(analysis({ rates: '   ' }), fact)).toEqual({
      ok: false, reason: 'shape-invalid', detail: 'shape:top-level:missing:rates'
    })
    const { riskAssets: _omitted, ...withoutRisk } = analysis()
    expect(validateMetricDeviationAnalysis(withoutRisk, fact).ok).toBe(false)
  })

  it('accepts the deviation rounded to one decimal: 0.1 against +0.13pp (not a fabrication)', () => {
    /* 用户 2026-12-09：偏离那条比**数值**，不比字面。手写「偏离 0.1 个百分点」是同一个数。 */
    const result = validateMetricDeviationAnalysis(
      analysis({ summary: '核心年率高于预期，偏离 0.1 个百分点，是这一轮里少见的向上偏离。' }),
      { actual: '3.33%', consensus: '3.20%', deviation: '+0.13pp', relativeDeviation: '+4.1%' }
    )
    expect(result.ok).toBe(true)
  })

  it('summary 没写偏离：**照发**，只记一条 note（内容不拦稿）', () => {
    const result = validateMetricDeviationAnalysis(
      analysis({ summary: '核心年率高于预期，市场需要重新定价。' }),
      fact
    )
    expect(result.ok).toBe(true)
    expect(result.ok && result.notes).toContain('deviation-not-stated')
  })

  it('正文写了快照里没有的数：**照发**，只记 note（读者看到的是原文）', () => {
    const result = validateMetricDeviationAnalysis(
      analysis({ summary: '核心年率 3.36%，比预期高 +0.1pp。' }),
      fact
    )
    expect(result.ok).toBe(true)
    expect(result.ok && result.notes).toContain('number-untraced:3.36')
  })

  it('accepts a number that the card itself would print identically', () => {
    /* 判据是「卡片印出来的那一位」。3.34 与 3.3 在一位小数上是同一个数，读者看到的一样； */
    expect(validateMetricDeviationAnalysis(
      analysis({ summary: '核心年率 3.34%，比预期高 +0.1pp。' }), fact).ok).toBe(true)
    /* 人数类零位小数：卡片把 317.4K 印成 317K，正文写 317K 就是有出处；写 317.6K 是另一个数。 */
    const payroll = { actual: '317K', consensus: '290K', deviation: '+27K' }
    expect(validateMetricDeviationAnalysis(
      { summary: '新增就业 317K，比预期高 +27K。', rates: '对利率偏鹰。', riskAssets: '对风险资产偏空。' },
      payroll).ok).toBe(true)
    // 317.6K 与卡片印的 317K 不是一个数：照发，只记 note——不因为一个字面差异丢掉整段解读。
    const offByOne = validateMetricDeviationAnalysis(
      { summary: '新增就业 317.6K，比预期高 +27K。', rates: '对利率偏鹰。', riskAssets: '对风险资产偏空。' },
      payroll)
    expect(offByOne.ok).toBe(true)
    expect(offByOne.ok && offByOne.notes).toContain('number-untraced:317.6')
  })

  it('日期、期次、前值都在正文里：照发，各记一条 note（哪几个数找不到出处要能查）', () => {
    const period = validateMetricDeviationAnalysis(
      analysis({ summary: '2026 年 10 月核心年率 3.3%，比预期高 +0.1pp。' }),
      fact
    )
    expect(period.ok).toBe(true)
    expect(period.ok && period.notes).toEqual(expect.arrayContaining(['number-untraced:2026', 'number-untraced:10']))

    const previous = validateMetricDeviationAnalysis(
      analysis({ summary: '核心年率 3.3%，比预期高 +0.1pp，前值 2.9%。' }),
      fact
    )
    expect(previous.ok).toBe(true)
    expect(previous.ok && previous.notes).toContain('number-untraced:2.9')
  })

  it('allows the integer form of a change figure the card prints with a unit', () => {
    const payroll = { actual: '317K', consensus: '290K', deviation: '+27K' }
    const result = validateMetricDeviationAnalysis(
      { summary: '新增就业 317K，比预期高 +27K。', rates: '对利率偏鹰。', riskAssets: '对风险资产偏空。' },
      payroll
    )
    expect(result.ok).toBe(true)
  })

  it('caps caveats at three and keeps the closed reason list short', () => {
    expect(metricDeviationAnalysisShape.maxCaveats).toBe(3)
    expect(validateMetricDeviationAnalysis(analysis({ caveats: ['a', 'b', 'c', 'd'] }), fact).ok).toBe(false)
    expect(metricDeviationFailureReasons).toEqual([
      'model-error', 'shape-invalid', 'number-untraced', 'unsafe-content', 'timeout', 'not-enabled'
    ])
  })

  it('reads +0.1pp as the number 0.1 (the unit is not part of the comparison)', () => {
    expect(numbersIn('比预期高 +0.1pp')).toEqual([0.1])
  })
})
