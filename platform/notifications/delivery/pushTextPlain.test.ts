import { describe, expect, it } from 'vitest'

import { formatPushText } from './channelPushPort'
import { toPlainChannelText } from './pushTextPlain'

describe('toPlainChannelText', () => {
  it('removes heading, bold, inline-code and list markers but keeps the words', () => {
    const text = [
      '## 这次变动',
      '**10 年期收益率**上行 8bp，`2 年期` 上行 4bp。',
      '- 实际利率：1.92%',
      '- 政策路径：下次会议**约 84%**'
    ].join('\n')
    expect(toPlainChannelText(text)).toBe([
      '这次变动',
      '10 年期收益率上行 8bp，2 年期 上行 4bp。',
      '· 实际利率：1.92%',
      '· 政策路径：下次会议约 84%'
    ].join('\n'))
  })

  it('keeps plain text byte-for-byte', () => {
    const text = '这次变动：10 年期收益率上行 8bp，实际利率 1.92%。\n\n第二段。'
    expect(toPlainChannelText(text)).toBe(text)
  })

  it('keeps code-block contents and drops the fences', () => {
    expect(toPlainChannelText('说明\n```\n**原样**保留\n```\n结束')).toBe('说明\n**原样**保留\n结束')
  })

  it('turns a markdown table into readable rows without the separator line', () => {
    const text = ['| 变量 | 读数 |', '|---|---|', '| 10Y | 4.2% |', '| 2Y | 4.1% |'].join('\n')
    expect(toPlainChannelText(text)).toBe(['变量 / 读数', '10Y / 4.2%', '2Y / 4.1%'].join('\n'))
  })

  it('keeps link text and url without markdown syntax', () => {
    expect(toPlainChannelText('见 [官方发布页](https://example.com/a) 和 ![图](https://example.com/a.png)'))
      .toBe('见 官方发布页 (https://example.com/a) 和 图')
  })

  it('drops blockquote markers and horizontal rules', () => {
    expect(toPlainChannelText('> 一句引用\n\n---\n\n正文')).toBe('一句引用\n\n\n正文')
  })

  it('does not eat an ordinary multiplication asterisk or a C# heading', () => {
    expect(toPlainChannelText('2 * 3 = 6 与 C# 语言')).toBe('2 * 3 = 6 与 C# 语言')
  })
})

describe('formatPushText plain text', () => {
  it('applies the plain-text conversion to title, body and reason', () => {
    const text = formatPushText({
      title: '**辰龙**宏观解读',
      body: '## 这次变动\n- 10Y 上行 **8bp**',
      reason: '来自 `macro` 信号',
      actionLabels: {}
    })
    expect(text).toBe('辰龙宏观解读\n\n这次变动\n· 10Y 上行 8bp\n\n来自 macro 信号')
  })
})
