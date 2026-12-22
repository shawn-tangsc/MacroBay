import { describe, expect, it } from 'vitest'

import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * A5：持仓 profile 随包后的包内守卫（配置不变式）。
 *
 * 产品侧 `analysisSessionProfilesPositioning.test.ts` 仍跑完整问答流程；这里钉住
 * 这次的搬迁没有改掉六问顺序、骨架问、每问读数白名单与叙述分段。
 */
describe('derivatives positioning profile (A5)', () => {
  it('keeps the six questions and their order', () => {
    expect(positioningProfile.id).toBe('positioning')
    expect(positioningProfile.questions.map((question) => question.id))
      .toEqual(['previous', 'judgement', 'transmission', 'expectation', 'plan', 'chip'])
    expect(positioningProfile.questions.filter((question) => question.fatal).map((question) => question.id))
      .toEqual(['previous', 'judgement'])
  })

  it('keeps each question metric whitelist and the BTC/ETH subject filter', () => {
    const metricsOf = (id: string): readonly string[] =>
      positioningProfile.questions.find((question) => question.id === id)?.metrics ?? []
    expect(metricsOf('previous')).toEqual([
      'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
      'long-short-ratio-top-position', 'long-short-ratio-top-account', 'long-short-ratio-all-account',
      'footprint-densest-low-usd', 'footprint-densest-high-usd',
      'footprint-densest-share-percent', 'footprint-densest-distance-pct'
    ])
    expect(metricsOf('judgement')).toEqual(['funding-rate-percent', 'positioning-state', 'price-return-24h'])
    expect(metricsOf('transmission')).toEqual(['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band'])
    for (const id of ['expectation', 'plan', 'chip']) expect(metricsOf(id)).toEqual([])
    expect(positioningProfile.questions.find((question) => question.id === 'previous')?.subjects)
      .toEqual(['BTC', 'ETH'])
  })

  it('keeps the narrative sections, plan/chip and summaryFrom wiring', () => {
    expect(positioningProfile.narrative.labels).toBe('positioning')
    expect(positioningProfile.narrative.sections).toEqual([
      { key: 'previous', from: ['previous'] },
      { key: 'judgement', from: ['judgement'] },
      { key: 'expectation', from: ['transmission', 'expectation'] },
      { key: 'plan', from: ['plan'] }
    ])
    expect(positioningProfile.planQuestionId).toBe('plan')
    expect(positioningProfile.chipQuestionId).toBe('chip')
    expect(positioningProfile.summaryFrom).toBe('previous')
  })

  it('keeps the domain-owned four section labels in both languages (B4-3)', () => {
    expect(positioningNarrativeSectionLabels).toEqual({
      'zh-CN': { previous: '持仓与价格', judgement: '费率与拥挤', expectation: '环境与接下来盯什么', plan: '操作建议' },
      'en-US': { previous: 'Open interest and price', judgement: 'Funding and crowding', expectation: 'Backdrop and what to watch', plan: 'What to do' }
    })
  })
})
