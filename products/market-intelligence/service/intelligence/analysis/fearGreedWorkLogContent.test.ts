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

  it('指数读不到：对象不空白，摘要写「这次没读到」', () => {
    const content = fearGreedWorkLogContent([fact('fear-greed-band', 'greed')])
    expect(content.titleParams.object).toBe('恐惧贪婪指数 · 这次没读到')
    expect(String(content.payload.summary)).toContain('这次没有读到')
    expect(String(content.payload.summary)).not.toBe('')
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
