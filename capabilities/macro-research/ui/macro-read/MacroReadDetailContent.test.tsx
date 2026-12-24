// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { MacroReadDetailContent } from './MacroReadDetailContent'

describe('宏观解读详情内容', () => {
  it('详情抽屉里显示全部五块，卡片上藏起来的推翻条件与接下来也在', () => {
    const html = renderToStaticMarkup(createElement(MacroReadDetailContent, {
      paragraphs: ['结论一句', '为什么', '已定价 87%\n\n若实际利率跌回 2.75% 以下则改', '接下来怎么做']
    }))
    for (const label of ['结论', '为什么', '已定价多少', '什么情况推翻', '接下来怎么做']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('若实际利率跌回 2.75% 以下则改')
    expect(html).toContain('接下来怎么做')
  })

  it('段落数不是四段时按原文平铺，不硬套标签', () => {
    const html = renderToStaticMarkup(createElement(MacroReadDetailContent, {
      paragraphs: ['只有一段']
    }))
    expect(html).toContain('只有一段')
    expect(html).not.toContain('macro-read-detail__label')
  })
})
