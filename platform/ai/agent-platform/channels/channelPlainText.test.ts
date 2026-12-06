import { describe, expect, it } from 'vitest'

import { toChannelPlainText } from './channelPlainText'

/**
 * 频道出站正文纯文本化。用户 2026-12-06：手机端不渲染 markdown，读者看到的是符号。
 * 这里守的是「去掉标记、保留字」，以及不能把算术、金额、中文标点当成排版吃掉。
 */
describe('toChannelPlainText', () => {
  it('a) 粗体 + 标题 + 无序列表：标记全去掉，字都在', () => {
    const input = ['## 今日要点', '- **美元**走弱', '* 黄金站稳', '- 纳指回补缺口'].join('\n')
    const output = toChannelPlainText(input)
    expect(output).not.toContain('**')
    expect(output).not.toContain('#')
    expect(output.split('\n').some((line) => line.trimStart().startsWith('- '))).toBe(false)
    expect(output).toContain('今日要点')
    expect(output).toContain('美元走弱')
    expect(output).toContain('· ')
  })

  it('b) 表格：去掉竖线与分隔行，单元格用 · 连', () => {
    const input = ['| 指标 | 数值 |', '|---|---|', '| 美元指数 | 98.2 |'].join('\n')
    const output = toChannelPlainText(input)
    expect(output).not.toContain('|')
    expect(output).not.toContain('---')
    expect(output).toContain('指标 · 数值')
    expect(output).toContain('美元指数 · 98.2')
  })

  it('c) 代码围栏：围栏与语言标记去掉，代码一字不少（里面的 * 不当强调）', () => {
    const input = ['```bash', 'echo "a*b"', '  ls -la', '```'].join('\n')
    expect(toChannelPlainText(input)).toBe('echo "a*b"\n  ls -la')
  })

  it('d) 链接变成「文字（url）」，URL 原样保留', () => {
    expect(toChannelPlainText('见[日报](https://example.com/brief)').includes('日报（https://example.com/brief）')).toBe(true)
  })

  it('e) 纯文本原样；再过一次不变（幂等）', () => {
    const plain = '收到 1 张图片，没有文字。\n第二行'
    expect(toChannelPlainText(plain)).toBe(plain)
    expect(toChannelPlainText(toChannelPlainText('**粗**'))).toBe('粗')
  })

  it('f) 边界：算术、金额、中文标点不被改', () => {
    expect(toChannelPlainText('2*3 = 6')).toBe('2*3 = 6')
    expect(toChannelPlainText('$5,000 起')).toBe('$5,000 起')
    expect(toChannelPlainText('（括号）《书名》，句号。')).toBe('（括号）《书名》，句号。')
    expect(toChannelPlainText('a_b 与 c*d 保持')).toBe('a_b 与 c*d 保持')
  })
})