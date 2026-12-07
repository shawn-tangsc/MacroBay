import { describe, expect, it } from 'vitest'

import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'
import {
  newsEventTimeText, newsInterpretationReceivedLine, newsInterpretationSectionOrder,
  newsInterpretationSectionTitles, newsInterpretationShapeRule, renderNewsInterpretationText
} from './newsInterpretationTemplate'

/**
 * 舆情解读的最终标准文案（用户 2026-12-07）：
 * 固定五段、顺序不许变、第一行固定「刚刚收到消息」；第二行是**事件发生时间**（不是发布时间）。
 */
const base = {
  sourceLabel: '币安广场',
  what: '币安因公钥已暴露，将约 24.86 万枚比特币转入新钱包。',
  market: '影响 BTC 现货与托管信心，经交易所净流出传导。',
  judgement: '中性偏空：托管风险上升；若 24 小时内净流入转正，此判断不成立。'
}

describe('五段标准文案', () => {
  it('renders the five sections in the fixed order, with the fixed first line', () => {
    const text = renderNewsInterpretationText(
      { ...base, eventTimeText: '据称在本周四', sourceUrl: 'https://example.com/news/1' }, 'zh-CN'
    )
    const titles = newsInterpretationSectionTitles['zh-CN']
    expect(text).toBe([
      `${newsInterpretationReceivedLine['zh-CN']}\n据称在本周四 · 币安广场`,
      `${titles.what}\n${base.what}`,
      `${titles.market}\n${base.market}`,
      `${titles.judgement}\n${base.judgement}`,
      `${titles.source}\n\nhttps://example.com/news/1`
    ].join('\n\n'))
    expect(newsInterpretationSectionOrder).toEqual(['when', 'what', 'market', 'judgement', 'source'])
  })

  it('says the news never stated when the event happened, instead of leaving the line out', () => {
    const text = renderNewsInterpretationText(base, 'zh-CN')
    const lines = text.split('\n')
    expect(lines[0]).toBe('刚刚收到消息')
    expect(lines[1]).toBe(`${newsInterpretationTemplateText.eventTimeMissing['zh-CN']} · 币安广场`)
  })

  it('never prints the publication time in the first section', () => {
    // 发布时间在原文链接里就有；把它印在段 1 等于把「新闻发布」说成「事件发生」——编事实。
    const text = renderNewsInterpretationText({
      ...base,
      // 过渡签名：旧调用方还在传发布时间，模板必须忽略它。
      when: { kind: 'published', text: '12-07 16:20' },
      whenText: '12-07 16:20'
    }, 'zh-CN')
    expect(text).not.toContain('12-07 16:20')
    expect(text.split('\n')[1]).toBe(`${newsInterpretationTemplateText.eventTimeMissing['zh-CN']} · 币安广场`)
  })

  it('uses the English fixed lines for an English reader, never the Chinese ones', () => {
    const withTime = renderNewsInterpretationText({ ...base, eventTimeText: 'reportedly on Thursday' }, 'en-US')
    expect(withTime.split('\n')[0]).toBe(newsInterpretationReceivedLine['en-US'])
    expect(withTime).not.toContain('刚刚收到消息')
    const without = renderNewsInterpretationText(base, 'en-US')
    expect(without).toContain(newsInterpretationTemplateText.eventTimeMissing['en-US'])
    expect(without).not.toContain('新闻未写明事件发生时间')
  })

  it('drops the source section entirely when the link is missing or not http(s)', () => {
    for (const sourceUrl of [undefined, '', 'not a url']) {
      const text = renderNewsInterpretationText({ ...base, ...(sourceUrl === undefined ? {} : { sourceUrl }) }, 'zh-CN')
      expect(text).not.toContain(newsInterpretationSectionTitles['zh-CN'].source)
      expect(text).not.toContain('()')
      expect(text).not.toContain('https://')
    }
  })

  it('renders a converted instant with the original wording kept for checking', () => {
    // 正文说「本周四」，按发布时间能换算 → 印时刻，并把原文括在后面；换算不了就只留原文。
    const withInstant = newsEventTimeText(
      { text: '本周四', instant: '2026-12-10T13:30:00.000Z' },
      { timeZone: 'Asia/Shanghai', language: 'zh-CN' }
    )!
    expect(withInstant).toContain('12-10 21:30')
    expect(withInstant).toContain('本周四')
    expect(newsEventTimeText({ text: '据称在本周四' }, { timeZone: 'Asia/Shanghai', language: 'zh-CN' })).toBe('据称在本周四')
    expect(newsEventTimeText(undefined, { timeZone: 'Asia/Shanghai', language: 'zh-CN' })).toBeUndefined()
  })

  it('states the five sections in the prompt rule from the same constant', () => {
    const rule = newsInterpretationShapeRule('zh-CN')
    for (const title of Object.values(newsInterpretationSectionTitles['zh-CN'])) expect(rule).toContain(title)
    expect(rule).toContain('什么情况下这个判断会错')
    expect(newsInterpretationShapeRule('en-US')).toContain('what would prove this wrong')
  })
})
