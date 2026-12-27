import { describe, expect, it } from 'vitest'

import { linkSegmentsOf } from './candidateLinkText'

describe('§9.54 候选详情正文 URL 切分（只认 http/https，文字逐字保留）', () => {
  it('无 URL / 空文本：单个文本段，内容原样', () => {
    expect(linkSegmentsOf('')).toEqual([{ kind: 'text', text: '' }])
    expect(linkSegmentsOf('没有链接的一段观点，保留\n换行与标点。')).toEqual([
      { kind: 'text', text: '没有链接的一段观点，保留\n换行与标点。' }
    ])
  })

  it('http/https 正常切分，前后文字、空格、换行逐字保留', () => {
    expect(linkSegmentsOf('开头 https://arkm.com/explorer/address/0xabc?x=1#h 结尾')).toEqual([
      { kind: 'text', text: '开头 ' },
      { kind: 'link', href: 'https://arkm.com/explorer/address/0xabc?x=1#h', text: 'https://arkm.com/explorer/address/0xabc?x=1#h' },
      { kind: 'text', text: ' 结尾' }
    ])
    expect(linkSegmentsOf('第一行\nhttp://example.com/a,b?q=1\n第三行')).toEqual([
      { kind: 'text', text: '第一行\n' },
      { kind: 'link', href: 'http://example.com/a,b?q=1', text: 'http://example.com/a,b?q=1' },
      { kind: 'text', text: '\n第三行' }
    ])
  })

  it('尾随中英文标点与右括号不并入 href，留在原文字里', () => {
    expect(linkSegmentsOf('见 https://example.com/x。后面')).toEqual([
      { kind: 'text', text: '见 ' },
      { kind: 'link', href: 'https://example.com/x', text: 'https://example.com/x' },
      { kind: 'text', text: '。后面' }
    ])
    expect(linkSegmentsOf('（https://example.com/x）')).toEqual([
      { kind: 'text', text: '（' },
      { kind: 'link', href: 'https://example.com/x', text: 'https://example.com/x' },
      { kind: 'text', text: '）' }
    ])
    expect(linkSegmentsOf('链接：https://example.com/x, 然后 也看 https://example.com/y.')).toEqual([
      { kind: 'text', text: '链接：' },
      { kind: 'link', href: 'https://example.com/x', text: 'https://example.com/x' },
      { kind: 'text', text: ', 然后 也看 ' },
      { kind: 'link', href: 'https://example.com/y', text: 'https://example.com/y' },
      { kind: 'text', text: '.' }
    ])
  })

  it('URL 内部成对括号不误伤；重复 URL 各自成链；刻意不剥离中间标点', () => {
    expect(linkSegmentsOf('https://en.wikipedia.org/wiki/Foo_(bar) 和 https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual([
      { kind: 'link', href: 'https://en.wikipedia.org/wiki/Foo_(bar)', text: 'https://en.wikipedia.org/wiki/Foo_(bar)' },
      { kind: 'text', text: ' 和 ' },
      { kind: 'link', href: 'https://en.wikipedia.org/wiki/Foo_(bar)', text: 'https://en.wikipedia.org/wiki/Foo_(bar)' }
    ])
  })

  it('非 http(s) 与裸域名不可点，原样文本', () => {
    for (const text of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'mailto:a@b.com',
      'arkm.com/explorer/address/0xabc',
      'https://',
      'http://'
    ]) {
      expect(linkSegmentsOf(text)).toEqual([{ kind: 'text', text }])
    }
  })

  it('URL 以中文字符/全角标点结束时边界正确；链接文字与 href 一致（可见文字=原 URL）', () => {
    const segments = linkSegmentsOf('原帖：https://x.com/EmberCN/status/2136990781051449851\n下一行')
    expect(segments).toEqual([
      { kind: 'text', text: '原帖：' },
      { kind: 'link', href: 'https://x.com/EmberCN/status/2136990781051449851', text: 'https://x.com/EmberCN/status/2136990781051449851' },
      { kind: 'text', text: '\n下一行' }
    ])
  })
})
