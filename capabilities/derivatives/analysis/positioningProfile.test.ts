import { describe, expect, it } from 'vitest'

import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * 2026-12-24 新输出口径的包内守卫：建议 → 依据（仓位状态）→ 要盯的三件事 → 什么情况下改口。
 *
 * 不再有方向问（chip）、不再有「建议 / 避免」两行动作问（plan 两行）、不再有环境三件套
 * （资金面 / 宏观 / 情绪）。四个问的读数白名单只留杠杆面读数。
 */
describe('derivatives positioning profile (2026-12-24)', () => {
  it('keeps the four output questions and their order', () => {
    expect(positioningProfile.id).toBe('positioning')
    expect(positioningProfile.questions.map((question) => question.id))
      .toEqual(['previous', 'judgement', 'expectation', 'plan'])
    expect(positioningProfile.questions.filter((question) => question.fatal).map((question) => question.id))
      .toEqual(['previous', 'judgement'])
    // 「什么情况下改口」是散文，不是两行动作模板。
    expect(positioningProfile.questions.find((question) => question.id === 'plan')?.shape).toBe('prose')
  })

  it('has no chip or plan action question left', () => {
    expect(positioningProfile.chipQuestionId).toBeUndefined()
    expect(positioningProfile.planQuestionId).toBeUndefined()
    expect(positioningProfile.questions.some((question) => question.id === 'chip')).toBe(false)
    expect(positioningProfile.questions.some((question) => question.id === 'transmission')).toBe(false)
  })

  it('keeps the leverage readings whitelist and drops the environment three', () => {
    const metricsOf = (id: string): readonly string[] =>
      positioningProfile.questions.find((question) => question.id === id)?.metrics ?? []
    const leverageMetrics = [
      'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
      'funding-rate-percent',
      'long-short-ratio-top-position', 'long-short-ratio-top-account', 'long-short-ratio-all-account',
      'footprint-densest-low-usd', 'footprint-densest-high-usd',
      'footprint-densest-share-percent', 'footprint-densest-distance-pct'
    ]
    for (const id of ['previous', 'judgement', 'expectation']) {
      expect(metricsOf(id)).toEqual(expect.arrayContaining(leverageMetrics))
      // X4（2026-12-24 已进分析快照）的读数也在白名单里：结算前预估 / 强平带 / 三组分位。
      expect(metricsOf(id)).toEqual(expect.arrayContaining([
        'funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent',
        'liquidation-band-below-distance-pct', 'liquidation-band-above-distance-pct',
        'liquidation-band-below-notional-usd', 'liquidation-map-total-notional-usd',
        'open-interest-change-4h-pct', 'open-interest-change-4h-percentile',
        'open-interest-change-24h-percentile', 'funding-rate-percentile',
        'long-short-ratio-top-position-percentile'
      ]))
    }
    expect(metricsOf('plan')).toEqual([])
    const all = positioningProfile.questions.flatMap((question) => question.metrics)
    for (const envMetric of ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band']) {
      expect(all).not.toContain(envMetric)
    }
    expect(all).not.toContain('positioning-state')
    const subjects = (id: string): readonly string[] | undefined =>
      positioningProfile.questions.find((question) => question.id === id)?.subjects
    for (const id of ['previous', 'judgement', 'expectation']) expect(subjects(id)).toEqual(['BTC', 'ETH'])
  })

  it('keeps the narrative sections and summaryFrom wiring', () => {
    expect(positioningProfile.narrative.labels).toBe('positioning')
    expect(positioningProfile.narrative.sections).toEqual([
      { key: 'previous', from: ['previous'] },
      { key: 'judgement', from: ['judgement'] },
      { key: 'expectation', from: ['expectation'] },
      { key: 'plan', from: ['plan'] }
    ])
    expect(positioningProfile.summaryFrom).toBe('previous')
  })

  it('keeps the domain-owned four section labels in both languages', () => {
    expect(positioningNarrativeSectionLabels).toEqual({
      'zh-CN': { previous: '建议', judgement: '依据', expectation: '要盯的三件事', plan: '什么情况下改口' },
      'en-US': { previous: 'Advice', judgement: 'Evidence', expectation: 'Three things to watch', plan: 'When to change the call' }
    })
  })

  it('writes action-sentence advice, position states and precision into the questions', () => {
    const questionOf = (id: string) => positioningProfile.questions.find((question) => question.id === id)
    expect(questionOf('previous')?.zh).toContain('第一句就是动作句')
    expect(questionOf('previous')?.zh).toContain('不写行情方向词')
    expect(questionOf('previous')?.zh).toContain('不凑整、不补 0')
    expect(questionOf('previous')?.zh).toContain('不许取平均')
    for (const state of ['新多', '空头回补', '新空', '多头被清', '判不出']) {
      expect(questionOf('judgement')?.zh).toContain(state)
    }
    expect(questionOf('judgement')?.zh).toContain('0.000178% 不许写成 0%')
    expect(questionOf('expectation')?.zh).toContain('带数、距离、时间')
    expect(questionOf('plan')?.zh).toContain('可核对的条件')
  })
})
