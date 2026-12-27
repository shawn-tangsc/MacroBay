import { describe, expect, it } from 'vitest'

import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * 2026-12-25 行业标准改版：后台三问（reasoning / invalidation 内部，report 唯一展示），
 * 读者只看到一段连续的话；旧的四问 / 四段标题不再声明。
 * 2026-12-27 起在三问之后追加可选观点卡问 postCard（非 fatal、不带读数、不进展示段）。
 */
describe('derivatives positioning profile (2026-12-25)', () => {
  it('keeps the three questions and their order, then the optional postCard question', () => {
    expect(positioningProfile.id).toBe('positioning')
    expect(positioningProfile.questions.map((question) => question.id))
      .toEqual(['reasoning', 'invalidation', 'report', 'postCard'])
    expect(positioningProfile.questions.filter((question) => question.fatal).map((question) => question.id))
      .toEqual(['reasoning', 'invalidation', 'report'])
    const postCard = positioningProfile.questions.find((question) => question.id === 'postCard')
    expect(postCard).toMatchObject({ shape: 'prose', fatal: false, metrics: [] })
  })

  it('has no chip, plan, transmission or old four-section questions left', () => {
    expect(positioningProfile.chipQuestionId).toBeUndefined()
    expect(positioningProfile.planQuestionId).toBeUndefined()
    for (const id of ['chip', 'plan', 'transmission', 'previous', 'judgement', 'expectation']) {
      expect(positioningProfile.questions.some((question) => question.id === id)).toBe(false)
    }
  })

  it('gives Q1/Q2 only the leverage readings they need and Q3 no new readings', () => {
    const metricsOf = (id: string): readonly string[] =>
      positioningProfile.questions.find((question) => question.id === id)?.metrics ?? []
    expect(metricsOf('reasoning')).toEqual(expect.arrayContaining([
      'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
      'funding-rate-percent', 'funding-rate-percentile',
      'long-short-ratio-top-position', 'long-short-ratio-top-position-percentile',
      'footprint-densest-distance-pct'
    ]))
    expect(metricsOf('invalidation')).toEqual(expect.arrayContaining([
      'funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent',
      'liquidation-band-below-distance-pct', 'liquidation-band-below-notional-usd',
      'liquidation-band-above-distance-pct', 'liquidation-map-total-notional-usd',
      'open-interest-change-4h-pct', 'price-return-24h'
    ]))
    expect(metricsOf('report')).toEqual([])
    expect(metricsOf('postCard')).toEqual([])
    const all = positioningProfile.questions.flatMap((question) => question.metrics)
    for (const envMetric of ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band']) {
      expect(all).not.toContain(envMetric)
    }
    expect(all).not.toContain('positioning-state')
    const subjects = (id: string): readonly string[] | undefined =>
      positioningProfile.questions.find((question) => question.id === id)?.subjects
    expect(subjects('reasoning')).toEqual(['BTC', 'ETH'])
    expect(subjects('invalidation')).toEqual(['BTC', 'ETH'])
  })

  it('declares only the report section and points summaryFrom at it', () => {
    expect(positioningProfile.narrative.labels).toBe('positioning')
    expect(positioningProfile.narrative.sections).toEqual([
      { key: 'report', from: ['report'] }
    ])
    expect(positioningProfile.summaryFrom).toBe('report')
  })

  it('keeps the single report label in both languages', () => {
    expect(positioningNarrativeSectionLabels).toEqual({
      'zh-CN': { report: '正文' },
      'en-US': { report: 'Report' }
    })
  })

  it('writes the three-question, one-paragraph industry standard into the questions', () => {
    const questionOf = (id: string) => positioningProfile.questions.find((question) => question.id === id)
    expect(questionOf('reasoning')?.zh).toContain('这一问不进给客户的正文')
    expect(questionOf('reasoning')?.zh).toContain('不铺全表')
    expect(questionOf('invalidation')?.zh).toContain('什么情况说明判断错了')
    expect(questionOf('invalidation')?.zh).toContain('这一问不进给客户的正文')
    expect(questionOf('report')?.zh).toContain('第一句给判断和该做什么')
    expect(questionOf('report')?.zh).toContain('风平浪静时一句话就够')
    expect(questionOf('report')?.zh).toContain('不凑段、不凑条、不设小标题')
    expect(questionOf('report')?.zh).toContain('200–300 字')
    expect(questionOf('report')?.zh).toContain('只复用前两问已给的读数')
    expect(questionOf('report')?.en).toContain('one natural-language flash note')
  })
})
