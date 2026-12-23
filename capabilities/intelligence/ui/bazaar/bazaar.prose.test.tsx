// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { NewsDetail } from './NewsDetail'
import { BazaarProse, parseBazaarProse } from './bazaarProse'
import { bazaarFixtureSnapshot } from './bazaarFixtureData'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

function render(element: ReturnType<typeof createElement>): HTMLDivElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => { root.render(element) })
  return host
}

describe('解读正文行内格式化', () => {
  it('只把 http/https 的 [文字](目标) 变成链接，其他目标只显示文字', () => {
    const paragraphs = parseBazaarProse(
      '据 [The Block](https://www.theblock.co/a) 与 [来源](http://example.com/b) 报道；相对 [文字](/zh-CN)、危险 [x](javascript:alert(1))、邮件 [m](mailto:a@b.c)。'
    )
    const tokens = paragraphs.flat()
    expect(tokens.filter((token) => token.type === 'link')).toEqual([
      { type: 'link', label: 'The Block', href: 'https://www.theblock.co/a' },
      { type: 'link', label: '来源', href: 'http://example.com/b' }
    ])
    const text = tokens.filter((token) => token.type === 'text').map((token) => token.value).join('')
    expect(text).toContain('相对 文字、危险 x、邮件 m。')
    expect(text).not.toContain('/zh-CN')
    expect(text).not.toContain('javascript:')
    expect(text).not.toContain('mailto:')
  })

  it('支持多链接、中文与超长无空格链接文字，且不执行 HTML', () => {
    const longLabel = '超长链接文字'.repeat(20)
    const paragraphs = parseBazaarProse(
      `据 [链捕手](https://a.com/1) 与 [${longLabel}](https://b.com/2) 报道。<b>粗体</b>`
    )
    const tokens = paragraphs.flat()
    expect(tokens.filter((token) => token.type === 'link').map((token) => token.label)).toEqual([
      '链捕手',
      longLabel
    ])
    const host = render(createElement(BazaarProse, { text: '据 [The Block](https://www.theblock.co/a) 报道。<b>x</b>' }))
    const anchor = host.querySelector('a.inline-link')
    expect(anchor?.textContent).toBe('The Block')
    expect(anchor?.getAttribute('href')).toBe('https://www.theblock.co/a')
    expect(anchor?.getAttribute('target')).toBe('_blank')
    expect(anchor?.getAttribute('rel')).toBe('noreferrer')
    expect(host.textContent).not.toContain('](')
    expect(host.textContent).not.toContain('https://www.theblock.co/a')
    expect(host.querySelector('b')).toBeNull()
    expect(host.textContent).toContain('<b>x</b>')
  })

  it('单换行成 br，空行分段', () => {
    const paragraphs = parseBazaarProse('第一行\n第二行\n\n第二段')
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[0]?.filter((token) => token.type === 'break')).toHaveLength(1)
    expect(paragraphs[1]?.map((token) => token.type === 'text' ? token.value : '').join('')).toBe('第二段')
  })

  it('详情两段走阅读卡，单块占满，缺块不画容器', () => {
    const base = bazaarFixtureSnapshot.news.find((item) => item.analyzed)!
    const host = render(createElement(NewsDetail, {
      item: { ...base, interpretationFact: '据 [币安公告](https://nexualpha.com/x)，活动开始。', market: '影响币安平台与 X。' },
      resolveText: resolveZh, time: timeUtc
    }))
    expect(host.querySelectorAll('.read-stack > .read-grid > .read-copy')).toHaveLength(2)
    expect(host.querySelector('.read-copy--fact h4')?.textContent).toBe('解读 · 事实')
    expect(host.querySelector('.read-copy--market h4')?.textContent).toBe('解读 · 市场影响')
    expect(host.querySelector('.read-copy--fact a.inline-link')?.textContent).toBe('币安公告')
    expect(host.querySelector('.read-copy--fact .prose')?.textContent).not.toContain('](')
    expect(host.querySelector('.read-copy--fact .prose')?.textContent).not.toContain('https://')
    expect(host.querySelector('.read-copy--market .prose')?.textContent).toBe('影响币安平台与 X。')

    const single = render(createElement(NewsDetail, {
      item: { ...base, interpretationFact: '只有事实。', market: null },
      resolveText: resolveZh, time: timeUtc
    }))
    expect(single.querySelectorAll('.read-copy')).toHaveLength(1)
    expect(single.querySelector('.read-copy--fact')).not.toBeNull()

    const none = render(createElement(NewsDetail, {
      item: { ...base, fact: '同一句', interpretationFact: '同一句', market: null },
      resolveText: resolveZh, time: timeUtc
    }))
    expect(none.querySelector('.read-stack')).toBeNull()
  })
})
