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

  it('says nothing about a missing event time — no 「未写明」 line at all', () => {
    // 用户 2026-12-08：「没说明时间，就不要具体说了」。没时间就只剩固定文案 + 来源，绝不印「未写明」。
    const text = renderNewsInterpretationText(base, 'zh-CN')
    const lines = text.split('\n')
    expect(lines[0]).toBe('刚刚收到消息')
    expect(lines[1]).toBe('币安广场')
    for (const forbidden of ['未写明', '未提供', '不详', '未知时间']) expect(text).not.toContain(forbidden)
  })

  it('never prints an internal source id, even when one is passed', () => {
    // 截图里那行 `· binance-square-news` 是内部 slug：读者看不懂，也不许上屏。
    const text = renderNewsInterpretationText({ ...base, sourceLabel: 'binance-square-news', eventTimeText: '本周四' }, 'zh-CN')
    expect(text).not.toContain('binance-square-news')
    expect(text.split('\n')[1]).toBe('本周四')
    // 没有展示名、只有 id：整段来源不显示，也不回落成 id。
    const onlyId = renderNewsInterpretationText({ ...base, sourceLabel: 'binance-square-news' }, 'zh-CN')
    // 只有 id ＝没有可显示的名字：段 1 就只剩固定文案一行，不留空行、不回落 id。
    expect(onlyId.split('\n')[0]).toBe(newsInterpretationReceivedLine['zh-CN'])
    expect(onlyId).not.toContain('binance-square-news')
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
    expect(text.split('\n')[1]).toBe('币安广场')
  })

  it('uses the English fixed lines for an English reader, never the Chinese ones', () => {
    const withTime = renderNewsInterpretationText({ ...base, eventTimeText: 'reportedly on Thursday' }, 'en-US')
    expect(withTime.split('\n')[0]).toBe(newsInterpretationReceivedLine['en-US'])
    expect(withTime).not.toContain('刚刚收到消息')
    const without = renderNewsInterpretationText(base, 'en-US')
    expect(without).not.toContain('未写明')
    expect(without).not.toContain('does not state')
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
