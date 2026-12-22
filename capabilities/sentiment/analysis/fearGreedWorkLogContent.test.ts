import { describe, expect, it } from 'vitest'

import { fearGreedWorkLogContent } from './fearGreedWorkLogContent'

const fact = (metric: string, value: string | number | null) => ({ metric, value })

describe('fearGreedWorkLogContent', () => {
  it('对象读得出指数与档位，摘要两行内写着读数、跨档变化与走向', () => {
    const content = fearGreedWorkLogContent([
      fact('fear-greed-index', 62),
      fact('fear-greed-band', 'greed'),
      fact('fear-greed-previous-band', 'fear'),
      fact('fear-greed-change-points', 9),
      fact('fear-greed-band-streak-days', 1)
    ])
    expect(content.titleParams.object).toBe('恐惧贪婪 62 · 贪婪档')
    const lines = String(content.payload.summary).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('读数 62')
    expect(lines[0]).toContain('较上次发布 +9 点')
    expect(lines[0]).toContain('跨档：恐惧→贪婪')
    expect(lines[1]).toContain('情绪在走高')
  })

  it('同档内测到变化，摘要不写成跨档', () => {
    const content = fearGreedWorkLogContent([
      fact('fear-greed-index', 45),
      fact('fear-greed-band', 'neutral'),
      fact('fear-greed-previous-band', 'neutral'),
      fact('fear-greed-change-points', -3)
    ])
    expect(content.titleParams.object).toBe('恐惧贪婪 45 · 中性档')
    expect(String(content.payload.summary)).toContain('在档内')
    expect(String(content.payload.summary)).not.toContain('跨档')
    expect(String(content.payload.summary)).toContain('情绪在走低')
  })

  it('走低带负号、走高带正号——方向不许写反', () => {
    const falling = fearGreedWorkLogContent([fact('fear-greed-index', 30), fact('fear-greed-band', 'fear'), fact('fear-greed-change-points', -12)])
    expect(String(falling.payload.summary)).toContain('较上次发布 -12 点')
    expect(String(falling.payload.summary)).toContain('情绪在走低')
  })

  it('指数读不到：对象与摘要都留空，只留 completeness，不写任何具名占位', () => {
    const content = fearGreedWorkLogContent([fact('fear-greed-band', 'greed')])
    expect(content.titleParams).toEqual({})
    expect(content.payload.summary).toBeUndefined()
    expect(content.payload.completeness).toBe('no-reading')
    expect(JSON.stringify(content)).not.toContain('没读到')
    expect(JSON.stringify(content)).not.toContain('对象未提供')
  })

  it('没有对比读数时摘要仍有内容，不编一个变化', () => {
    const content = fearGreedWorkLogContent([fact('fear-greed-index', 62), fact('fear-greed-band', 'greed')])
    expect(content.titleParams.object).toBe('恐惧贪婪 62 · 贪婪档')
    expect(String(content.payload.summary)).toContain('没有与上一次发布的对比读数')
    expect(String(content.payload.summary).split('\n')).toHaveLength(1)
  })

  it('档位事实缺席时对象写「档位未给」，不拿指数猜档位词', () => {
    const content = fearGreedWorkLogContent([fact('fear-greed-index', 62)])
    expect(content.titleParams.object).toBe('恐惧贪婪 62 · 档位未给')
  })
})

describe('一句判断：只原样取本次结论的首句', () => {
  const facts = [
    fact('fear-greed-index', 62),
    fact('fear-greed-band', 'greed'),
    fact('fear-greed-previous-band', 'fear'),
    fact('fear-greed-change-points', 9)
  ]

  it('有判断时第二行是「判断：<原句>」，不再用走向句冒充', () => {
    const content = fearGreedWorkLogContent(facts, '情绪已从恐惧转到贪婪，但资金面没有跟上。若资金费率转正，这条判断作废。')
    const lines = String(content.payload.summary).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('判断：情绪已从恐惧转到贪婪，但资金面没有跟上。若资金费率转正，这条判断作废。')
    expect(String(content.payload.summary)).not.toContain('走向：')
  })

  it('没有判断时只报事实，不拼判断句', () => {
    const content = fearGreedWorkLogContent(facts)
    expect(String(content.payload.summary)).toContain('走向：情绪在走高')
    expect(String(content.payload.summary)).not.toContain('判断：')
  })

  it('判断是空白串时不写这一段', () => {
    const content = fearGreedWorkLogContent(facts, '   ')
    expect(String(content.payload.summary)).not.toContain('判断：')
  })
})
