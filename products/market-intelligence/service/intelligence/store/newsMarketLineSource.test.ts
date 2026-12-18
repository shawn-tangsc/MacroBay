import { describe, expect, it } from 'vitest'

import { newsMarketLinesOf } from './newsMarketLineSource'
import type { NewsMaterials } from '@capabilities/intelligence'

/**
 * 「影响哪些市场」的取值顺序（Chief 2026-12-13）：判读原句 → 素材表 → 判定读口老口径。
 *
 * 这条用例守的是**顺序**本身：三处都有值时先读第一处，不是各取一部分拼起来；
 * 空串当缺失（模型写空等于没答），三处全缺才 `undefined`。
 */
function materialsWith(market: string | undefined): NewsMaterials {
  return {
    text: market === undefined ? {} : { market },
    lists: {},
    numbers: {},
    booleans: {},
    failed: []
  }
}

describe('newsMarketLinesOf：影响哪些市场的唯一来源', () => {
  it('三处都有：判读原句优先，不拼三段', () => {
    expect(
      newsMarketLinesOf({
        interpretationMarket: '影响落在 Solana 生态的 DeFi 和审计方的可信度上。',
        materials: materialsWith('素材表里那句'),
        judgementMarkets: ['BTC', '美股']
      })
    ).toEqual(['影响落在 Solana 生态的 DeFi 和审计方的可信度上。'])
  })

  it('判读原句缺：回落素材表 market 行', () => {
    expect(newsMarketLinesOf({ materials: materialsWith('影响 ETH 现货的申赎通道。'), judgementMarkets: ['BTC'] })).toEqual([
      '影响 ETH 现货的申赎通道。'
    ])
  })

  it('前两处都缺：回落判定读口的 markets（老口径）', () => {
    expect(newsMarketLinesOf({ judgementMarkets: ['BTC', '美股'] })).toEqual(['BTC', '美股'])
  })

  it('空串与空白都算缺失，三处全缺 → undefined（调用方整段不写）', () => {
    expect(newsMarketLinesOf({ interpretationMarket: '  ', materials: materialsWith(''), judgementMarkets: [' ', ''] })).toBeUndefined()
    expect(newsMarketLinesOf({})).toBeUndefined()
  })

  it('去引号：模型给整句套了引号也不会带进殿行', () => {
    expect(newsMarketLinesOf({ interpretationMarket: '“影响落在美股。”' })).toEqual(['影响落在美股。'])
    expect(newsMarketLinesOf({ interpretationMarket: '"BTC"' })).toEqual(['BTC'])
  })
})
