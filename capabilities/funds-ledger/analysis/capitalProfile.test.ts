import { describe, expect, it } from 'vitest'

import { marketWatchAnalysisHookContributions } from '@capabilities/market-watch'

import { fundsLedgerReadableNames } from './capitalBase'
import { capitalProfile } from './capitalProfile'

/**
 * 未羊（资金面）这档配置的形状（原产品 analysis-runtime/analysisSessionCapitalProfile 用例迁回本包）。
 *
 * 守的是**配置本身**：问数、骨架、每问的读数白名单、四段归属、时间轴取哪一问。
 */
describe('资金面档位配置', () => {
  it('七问 + 芯片，骨架是「钱在进还是出」与「持续还是一次性」', () => {
    expect(capitalProfile.questions.map(question => question.id)).toEqual(['flow', 'persistence', 'divergence', 'watch', 'plan', 'story', 'chip'])
    expect(capitalProfile.questions.filter(question => question.fatal).map(question => question.id)).toEqual(['flow', 'persistence'])
    expect(capitalProfile.planQuestionId).toBe('plan')
    expect(capitalProfile.chipQuestionId).toBe('chip')
  })

  it('每问只带自己窗口的读数，且白名单里每个名字都真有中文名', async () => {
    const metricsOf = (id: string) => capitalProfile.questions.find(question => question.id === id)?.metrics
    expect(metricsOf('flow')).toEqual(['current-usd', 'change-1d-usd', 'etf-net-flow-usd'])
    expect(metricsOf('persistence')).toEqual(['change-7d-usd', 'change-30d-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'])
    expect(metricsOf('divergence')).toEqual(['price-return-24h', 'price-return-3d', 'relative-return-2h', 'divergence-flows-price', 'divergence-liquidity-leverage'])
    // 不带读数的三问：给一个空数组，不是给一句「随便写」。
    for (const id of ['watch', 'plan', 'chip']) expect(metricsOf(id)).toEqual([])

    // 白名单是精确 metric 名；名字由本包（ETF）与 market-watch（稳定币/价格/背离）的公开词表给。
    const marketWatchNames = await marketWatchAnalysisHookContributions[0]!.slots.readableNames?.()
    for (const question of capitalProfile.questions) {
      for (const metric of question.metrics) {
        const name = fundsLedgerReadableNames.metric?.[metric]?.['zh-CN']
          ?? (await Promise.resolve(marketWatchNames))?.metric?.[metric]?.['zh-CN']
        expect(name, `${question.id}:${metric}`).toBeTruthy()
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
})
