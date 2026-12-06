import { describe, expect, it } from 'vitest'

import { calendarEventProfile, fearGreedProfile, marketStateProfile, positioningProfile, sessionOpenProfile, sessionProfileIdOf } from './analysisSessionProfiles'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import { readableAnalysisName } from '../../../contracts/marketAnalysisReadableText'

/**
 * 每档一份配置（用户 2026-12-06 23:0x）：问题集由各模块线出规格，框架只读配置。
 * 这里钉住三档的**形状**：问数、骨架问、四段映射、动作/芯片指针、要不要账本触发读数。
 */
describe('档位配置', () => {
  it('盘口：五问，前两问骨架，四段按读者顺序', () => {
    expect(sessionOpenProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'expectation', 'plan', 'chip'])
    expect(sessionOpenProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous', 'judgement'])
    expect(sessionOpenProfile.narrative.sections.map(s => s.key)).toEqual(['previous', 'expectation', 'judgement', 'plan'])
    expect(sessionOpenProfile.triggerBrief).toBeUndefined()
  })

  it('发布解读：七问，传导与定价合成一段', () => {
    expect(calendarEventProfile.questions).toHaveLength(7)
    expect(calendarEventProfile.narrative.sections.find(s => s.key === 'expectation')?.from).toEqual(['transmission', 'pricing'])
    expect(calendarEventProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['event', 'variables'])
  })

  /** 子鼠：按市场状态线 2026-12-06 的规格——六问、前两问骨架、性质只读账本触发读数。 */
  it('市场状态：六问、骨架是「这一拍」与「性质」、白名单逐条都能译成人话', () => {
    expect(marketStateProfile.questions.map(q => q.id)).toEqual(['move', 'nature', 'sync', 'watch', 'plan', 'chip'])
    expect(marketStateProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['move', 'nature'])
    expect(marketStateProfile.narrative.sections).toEqual([
      { key: 'previous', from: ['move'] },
      { key: 'judgement', from: ['nature'] },
      // 六问各自独立（`watch` 不并成 `sync` 的一部分）；四段只有四个段位，详情里这两问同段。
      { key: 'expectation', from: ['sync', 'watch'] },
      { key: 'plan', from: ['plan'] }
    ])
    expect(marketStateProfile.planQuestionId).toBe('plan')
    expect(marketStateProfile.chipQuestionId).toBe('chip')
    // 账本触发读数还没覆盖市场状态，这一版不开（见配置里的注释）。
    expect(marketStateProfile.triggerBrief).toBeUndefined()
    for (const id of ['plan', 'chip'] as const) {
      expect(marketStateProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    }
    // 白名单是规格 §一 逐条给的：长度与首项钉住，防止被「顺手统一」成别的窗口。
    expect(marketStateProfile.questions.find(q => q.id === 'move')?.metrics).toEqual([
      'price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'gold-price-usd-oz'
    ])
    expect(marketStateProfile.questions.find(q => q.id === 'nature')?.metrics).toEqual([
      'price-return-15m', 'price-return-2h', 'price-return-8h', 'relative-return-2h',
      'dollar-index-return-1h', 'dollar-index-return-4h', 'us-10y-yield-change-1d'
    ])
  })

  /**
   * 「写不存在即红」：白名单里的每个 metric 都要在词表里有一条人话名。
   * 写错一个的名字不会报错——那一问只会切出 0 条读数、变成一句缺口，而缺口看起来像「今天没数据」。
   */
  it('市场状态：白名单里没有写不出来的 metric', () => {
    for (const question of marketStateProfile.questions) {
      for (const metric of question.metrics) {
        expect(readableAnalysisName(analysisModelVocabulary, 'metric', metric), `${question.id} 的 ${metric} 没有可读名`)
          .not.toBe(metric)
      }
    }
  })

  it('按生肖选配置，认不出就不走多轮', () => {
    expect(sessionProfileIdOf('scheduledOpen')).toBe('session-open')
    expect(sessionProfileIdOf('macro-calendar')).toBe('calendar-event')
    expect(sessionProfileIdOf('market-state')).toBe('market-state')
    // fear-greed / open-interest 在接虎与狗之后各自有了配置（见下面「虎 / 狗两档」）。
    expect(sessionProfileIdOf('fear-greed')).toBe('fear-greed')
    expect(sessionProfileIdOf(undefined)).toBeUndefined()
  })
})

/**
 * 寅虎（恐惧贪婪）与戌狗（永续持仓与费率）两档配置（两条线 2026-12-06 规格）。
 * 只核**配置形状**：问数、骨架、四段映射、不带数的问、时间轴取句。
 */
describe('虎 / 狗两档', () => {
  it('寅虎：五问，只有指数那一问是骨架，动作与芯片不带数', () => {
    expect(fearGreedProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'expectation', 'plan', 'chip'])
    expect(fearGreedProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous'])
    expect(fearGreedProfile.questions.find(q => q.id === 'previous')?.metrics).toEqual([
      'fear-greed-index', 'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days'
    ])
    for (const id of ['plan', 'chip'] as const) expect(fearGreedProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    // 时间轴取第 1 问首句（指数与档位）。
    expect(fearGreedProfile.narrative.labels).toBe('fear-greed')
  })

  it('戌狗：六问，前两问骨架，性质一段由费率与背离两问合成', () => {
    expect(positioningProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'transmission', 'expectation', 'plan', 'chip'])
    expect(positioningProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous', 'judgement'])
    expect(positioningProfile.narrative.sections.find(s => s.key === 'judgement')?.from).toEqual(['judgement', 'transmission'])
    for (const id of ['expectation', 'plan', 'chip'] as const) {
      expect(positioningProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    }
    expect(positioningProfile.narrative.labels).toBe('positioning')
  })

  it('两档都按生肖选得到配置，别的生肖仍不走多轮', () => {
    expect(sessionProfileIdOf('fear-greed')).toBe('fear-greed')
    expect(sessionProfileIdOf('open-interest')).toBe('positioning')
    expect(sessionProfileIdOf('news-sentiment')).toBeUndefined()
  })
})
