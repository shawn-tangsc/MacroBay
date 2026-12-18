import { describe, expect, it } from 'vitest'

import { newsWorkLogContentOf, newsWorkLogSummaryOf } from '@capabilities/intelligence'

/**
 * 殿行摘要口径（Chief 2026-12-12）：`影响哪些市场 · 谁最关心`。
 * 量级与方向都是内部标签，不进读者可见的这一行。
 */
const REAL = {
  titleZh: '参议院即将在停摆期限前数小时审议资金法案',
  title: 'Senate to vote on funding bill hours before shutdown deadline',
  markets: ['BTC', '美股'] as const,
  audience: '美国汽车制造商'
}

describe('殿行内容：对象 + 影响市场/受众', () => {
  it('真实样本：对象是中文标题，摘要是「市场 · 受众」', () => {
    const content = newsWorkLogContentOf('item-binance-square-news:397762332201691', REAL)
    expect(content).toEqual({
      object: '参议院即将在停摆期限前数小时审议资金法案',
      summary: 'BTC、美股 · 美国汽车制造商'
    })
  })

  it('缺市场的回落顺序：只有市场 → 只有受众 → 一句价值', () => {
    expect(newsWorkLogSummaryOf({ markets: ['BTC'] })).toBe('BTC')
    expect(newsWorkLogSummaryOf({ audience: '矿企' })).toBe('矿企')
    expect(newsWorkLogSummaryOf({ markets: [], audience: undefined, valueLine: '每周卖币等于固定卖压' })).toBe(
      '每周卖币等于固定卖压'
    )
  })

  it('三样全缺 → 不写 summary；标题也缺才整条 undefined', () => {
    expect(newsWorkLogContentOf('item-a', { title: REAL.title })).toEqual({ object: REAL.title })
    expect(newsWorkLogContentOf('item-a', {})).toBeUndefined()
    expect(newsWorkLogContentOf(undefined, REAL)).toBeUndefined()
  })

  it('摘要里不出现量级与方向词（内部标签不进读者可见行）', () => {
    const summary = newsWorkLogSummaryOf(REAL) ?? ''
    expect(summary).not.toMatch(/\d+\s*\/\s*(5|10)/)
    for (const word of ['偏多', '偏空', '中性', '混合']) expect(summary).not.toContain(word)
  })
})
