import { describe, expect, it } from 'vitest'

import {
  newsInterpretationReceivedLine, newsInterpretationSectionOrder, newsInterpretationSectionTitles,
  newsInterpretationShapeRule, renderNewsInterpretationText
} from './newsInterpretationTemplate'

/**
 * 舆情解读的最终标准文案（用户 2026-12-07）：固定五段、顺序不许变、第一句固定「刚刚收到消息」。
 *
 * 这里钉的是**渲染结果本身**——顺序、标题、第一行、链接段的有无。任一段挪位或删掉，断言直接红。
 */
const base = {
  whenText: '12-07 15:24',
  sourceLabel: '币安广场',
  what: '币安因公钥已暴露，将约 24.86 万枚比特币转入新钱包。',
  market: '影响 BTC 现货与托管信心，经交易所净流出传导。',
  judgement: '中性偏空：托管风险上升；若 24 小时内净流入转正，此判断不成立。'
}

describe('五段标准文案', () => {
  it('renders the five sections in the fixed order, with the fixed first line', () => {
    const text = renderNewsInterpretationText({ ...base, sourceUrl: 'https://example.com/news/1' }, 'zh-CN')
    const titles = newsInterpretationSectionTitles['zh-CN']
    expect(text).toBe([
      `${newsInterpretationReceivedLine['zh-CN']}\n12-07 15:24 · 币安广场`,
      `${titles.what}\n${base.what}`,
      `${titles.market}\n${base.market}`,
      `${titles.judgement}\n${base.judgement}`,
      `${titles.source}\n\nhttps://example.com/news/1`
    ].join('\n\n'))
    // 顺序由常量一份决定：任何一段被挪位，上面整串比较就红。
    expect(newsInterpretationSectionOrder).toEqual(['when', 'what', 'market', 'judgement', 'source'])
  })

  it('keeps the real time on the second line even when the reading is a catch-up run', () => {
    // 补跑时「刚刚」与真实时刻不符：第一句按用户定的固定文案，第二行必须是真实时刻，不写「刚刚」。
    const text = renderNewsInterpretationText({ ...base, whenText: '12-07 12:00', sourceLabel: 'CoinDesk' }, 'zh-CN')
    const lines = text.split('\n')
    expect(lines[0]).toBe('刚刚收到消息')
    expect(lines[1]).toBe('12-07 12:00 · CoinDesk')
    expect(lines[1]).not.toContain('刚刚')
  })

  it('uses the English fixed line for an English reader, never the Chinese one', () => {
    const text = renderNewsInterpretationText(base, 'en-US')
    expect(text.split('\n')[0]).toBe('Just received')
    expect(text).not.toContain('刚刚收到消息')
  })

  it('drops the source section entirely when the link is missing or not http(s)', () => {
    for (const sourceUrl of [undefined, '', 'not a url']) {
      const text = renderNewsInterpretationText({ ...base, ...(sourceUrl === undefined ? {} : { sourceUrl }) }, 'zh-CN')
      expect(text).not.toContain(newsInterpretationSectionTitles['zh-CN'].source)
      expect(text).not.toContain('()')
      expect(text).not.toContain('https://')
    }
  })

  it('states the five sections in the prompt rule from the same constant', () => {
    const rule = newsInterpretationShapeRule('zh-CN')
    for (const title of Object.values(newsInterpretationSectionTitles['zh-CN'])) expect(rule).toContain(title)
    expect(rule).toContain('什么情况下这个判断会错')
    expect(newsInterpretationShapeRule('en-US')).toContain('what would prove this wrong')
  })
})
