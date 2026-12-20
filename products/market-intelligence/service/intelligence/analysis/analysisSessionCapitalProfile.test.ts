import { describe, expect, it } from 'vitest'

import { analysisModelVocabulary } from '../analysis-runtime/analysisModelVocabulary'
import { capitalProfile, sessionProfileIdOf } from '../analysis-runtime/analysisSessionProfiles'

/**
 * 未羊（资金面）这档配置的形状（2026-12-06 规格，资金情绪 出、框架接线）。
 *
 * 这一组守的是**配置本身**，不是问答跑起来：问数、骨架、每问的读数白名单、四段归属、
 * 时间轴取哪一问。问答本身在 `analysisSessionCapitalDialogue.test.ts`。
 */
describe('资金面档位配置', () => {
  it('五问 + 芯片，骨架是「钱在进还是出」与「持续还是一次性」', () => {
    // 2026-12-15 问法改造：`story`（一句话故事）落在动作之前、芯片之前，共七问。
    expect(capitalProfile.questions.map(question => question.id)).toEqual(['flow', 'persistence', 'divergence', 'watch', 'plan', 'story', 'chip'])
    expect(capitalProfile.questions.filter(question => question.fatal).map(question => question.id)).toEqual(['flow', 'persistence'])
    expect(capitalProfile.planQuestionId).toBe('plan')
    expect(capitalProfile.chipQuestionId).toBe('chip')
  })

  it('每问只带自己窗口的读数，且白名单里每个名字都真有中文名', () => {
    const metricsOf = (id: string) => capitalProfile.questions.find(question => question.id === id)?.metrics
    expect(metricsOf('flow')).toEqual(['current-usd', 'change-1d-usd', 'etf-net-flow-usd'])
    expect(metricsOf('persistence')).toEqual(['change-7d-usd', 'change-30d-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'])
    expect(metricsOf('divergence')).toEqual(['price-return-24h', 'price-return-3d', 'relative-return-2h', 'divergence-flows-price', 'divergence-liquidity-leverage'])
    // 不带读数的三问：给一个空数组，不是给一句「随便写」。
    for (const id of ['watch', 'plan', 'chip']) expect(metricsOf(id)).toEqual([])
    // 白名单是**精确 metric 名**：写错一个字母就永远切不出读数，而失败形态是「每轮都写缺口」。
    for (const question of capitalProfile.questions) {
      for (const metric of question.metrics) {
        expect(analysisModelVocabulary.metric[metric], `${question.id}:${metric}`).toBeTruthy()
      }
    }
  })

  it('只有带读数的那三问有族名，动作与芯片没有——否则每一轮都被判成「一条都没读到」', () => {
    const familyOf = (id: string) => capitalProfile.questions.find(question => question.id === id)?.family
    for (const id of ['flow', 'persistence', 'divergence']) expect(familyOf(id)?.zh, id).toBeTruthy()
    // 空白名单 + 有族名 = 运行层判空切片，直接写缺口、永不调模型。
    for (const id of ['watch', 'plan', 'chip']) expect(familyOf(id), id).toBeUndefined()
  })

  it('四段用资金面自己的标题，时间轴那一行取第一问首句', () => {
    expect(capitalProfile.narrative.labels).toBe('capital')
    expect(capitalProfile.narrative.sections).toEqual([
      { key: 'previous', from: ['flow'] },
      { key: 'judgement', from: ['persistence'] },
      { key: 'expectation', from: ['divergence', 'watch'] },
      { key: 'plan', from: ['plan'] }
    ])
    // 时间轴行讲「钱在往哪走」，不是动作句。
    expect(capitalProfile.summaryFrom).toBe('flow')
  })

  it('未羊这一只生肖认到资金面这档；认不出的不硬塞', () => {
    expect(sessionProfileIdOf('capital')).toBe('capital')
    // 2026-12-07 起 fear-greed 接去寅虎那档（恐惧贪婪），不再落回「认不出」；真正认不出的用别的键验。
    expect(sessionProfileIdOf('fear-greed')).toBe('fear-greed')
    expect(sessionProfileIdOf('news-sentiment')).toBeUndefined()
  })
})
