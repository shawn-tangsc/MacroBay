import { describe, expect, it } from 'vitest'

import {
  buildMetricDeviationAnalysisInput,
  buildMetricDeviationAnalysisPrompt,
  metricDeviationAnalysisInputKeys
} from './metricDeviationAnalysisPrompt'

const fact = {
  period: '2026-10',
  actual: '3.3%',
  consensus: '3.2%',
  amountDisplay: '+0.1pp',
  direction: 'above' as const
}

describe('metricDeviationAnalysisPrompt', () => {
  it('carries exactly the numbers the contract will accept — and nothing about the future', () => {
    const input = buildMetricDeviationAnalysisInput(fact, { metricLabel: '核心 PCE 年率' })
    expect(Object.keys(input)).toEqual([...metricDeviationAnalysisInputKeys])
    /* 没有下一期预期、没有排期、没有前值：不许预测靠「没有输入可编」，不靠提示词自觉。 */
    expect(JSON.stringify(input)).not.toMatch(/next|forecast|schedule|previous|prior/i)
  })

  it('gives the model the deviation string verbatim, because summary must contain it', () => {
    const prompt = buildMetricDeviationAnalysisPrompt(buildMetricDeviationAnalysisInput(fact, { metricLabel: '核心 PCE 年率' }))
    expect(prompt.user).toContain('+0.1pp')
    expect(prompt.user).toContain('高于预期')
    expect(prompt.system).toContain('`summary`')
    expect(prompt.system).toContain('`rates`')
    expect(prompt.system).toContain('`riskAssets`')
  })

  it('says the ban as a requirement, not a word list', () => {
    const prompt = buildMetricDeviationAnalysisPrompt(buildMetricDeviationAnalysisInput(fact, { metricLabel: '核心 PCE 年率' }))
    expect(prompt.system).toContain('不许预测下一次发布')
    expect(prompt.system).toContain('不许出现任何其他数字')
    /* 不列举禁止用词：写成要求，措辞归模型。 */
    expect(prompt.system).not.toMatch(/禁止使用「|不得出现以下词语/u)
  })

  it('keeps the direction word out of the number list', () => {
    const below = buildMetricDeviationAnalysisPrompt(
      buildMetricDeviationAnalysisInput({ ...fact, amountDisplay: '−5K', direction: 'below' }, { metricLabel: '新增就业' })
    )
    expect(below.user).toContain('低于预期')
    expect(below.user).toContain('−5K')
  })
})
