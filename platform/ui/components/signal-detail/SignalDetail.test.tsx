// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SignalDetail } from './SignalDetail'

/**
 * 牌子背后的读数块。键是调用方的：这里用一个自造的解析器，平台不认识任何产品的词表。
 */
const COPY: Readonly<Record<string, string>> = {
  'test.title': '读数',
  'test.rule': '规则',
  'test.window': '窗口',
  'test.note': '这条是推断出来的，不是观测到的',
  'test.leg.a': 'A 腿',
  'test.leg.b': 'B 腿'
}
const resolveText = (key: string): string => COPY[key] ?? ''

const base = { id: 'signal-detail-test', titleKey: 'test.title', resolveText }

describe('SignalDetail', () => {
  it('renders the module text verbatim: the component formats nothing', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      rows: [{ labelKey: 'test.rule', value: '3.84×' }, { labelKey: 'test.window', value: '15 分钟' }],
      noteKey: 'test.note'
    }))
    // 区域由标题命名；标签是按传进来的键现解析的，值一字不改。
    expect(markup).toContain('aria-label="读数"')
    expect(markup).toContain('>规则<')
    expect(markup).toContain('3.84×')
    expect(markup).toContain('>15 分钟<')
    expect(markup).toContain('这条是推断出来的，不是观测到的')
    expect(markup).toContain('role="region"')
  })

  it('groups rows under their own labels, for a chip whose readings are one list per leg', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      groups: [
        { labelKey: 'test.leg.a', rows: [{ labelKey: 'test.rule', value: '在新鲜期内' }] },
        { labelKey: 'test.leg.b', rows: [{ labelKey: 'test.rule', value: '在新鲜期内' }] }
      ]
    }))
    expect(markup).toContain('A 腿')
    expect(markup).toContain('B 腿')
    expect(markup.match(/在新鲜期内/gu)).toHaveLength(2)
  })

  it('omits the note when the module has nothing to add', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      rows: [{ labelKey: 'test.rule', value: '持仓骤降' }]
    }))
    expect(markup).not.toContain('<p')
  })

  it('names the region from the caller resolver, so an unknown key never prints the key itself', () => {
    // 解析不出来就是空串（调用方的规矩），组件不拿键名兜底——兜底会把内部代号念给读者。
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      titleKey: 'test.missing'
    }))
    expect(markup).toContain('aria-label=""')
    expect(markup).not.toContain('test.missing')
  })
})
