import { describe, expect, it } from 'vitest'

import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'
import {
  cleanNewsSourceName, NEWS_JUDGEMENT_MAX_CHARACTERS,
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

describe('用户 2026-12-09 贴出的那五处', () => {
  it('puts the title on the same line as the fixed opening, after a colon', () => {
    const text = renderNewsInterpretationText({ title: 'Polymarket 结算争议', what: '一笔 50 枚 BTC 转账引发争议。', market: '', judgement: '偏空。', language: 'zh-CN' } as never, 'zh-CN')
    expect(text.split('\n')[0]).toBe('刚刚收到消息：Polymarket 结算争议')
  })

  it('does not repeat the headline in the 发生了什么 section', () => {
    const title = 'Polymarket 结算争议升级'
    const text = renderNewsInterpretationText({ title, what: title, market: '影响该合约。', judgement: '偏空。' } as never, 'zh-CN')
    expect(text).not.toContain(`发生了什么\n${title}`)
  })

  it('cleans the collector suffix off the source name, and hides an empty one', () => {
    expect(cleanNewsSourceName('CoinDesk RSS')).toBe('CoinDesk')
    expect(cleanNewsSourceName('CoinDesk News Feed')).toBe('CoinDesk')
    expect(cleanNewsSourceName('RSS')).toBeUndefined()
    const text = renderNewsInterpretationText({ sourceLabel: 'CoinDesk RSS', what: 'x', market: '影响现货。', judgement: '偏空。' } as never, 'zh-CN')
    expect(text).toContain('CoinDesk')
    expect(text).not.toContain('RSS')
  })

  it('keeps the judgement under 60 characters and rounds percentages to two decimals', () => {
    const long = `偏空：BTC 近 8 小时跌 0.6503%、3 日涨 5.5099%，${'再补一句'.repeat(20)}`
    const text = renderNewsInterpretationText({ what: 'x', market: '影响现货。', judgement: long } as never, 'zh-CN')
    expect(text).toContain('5.51%')
    expect(text).not.toContain('5.5099%')
    const judged = text.split('我的判断\n')[1]!.split('\n')[0]!
    expect(judged.length).toBeLessThanOrEqual(NEWS_JUDGEMENT_MAX_CHARACTERS)
  })
})

describe('2026-12-09 日本央行那条：空段、重复方向、标题粘来源', () => {
  it('drops the 发生了什么 section entirely when it only holds the placeholder line', () => {
    const text = renderNewsInterpretationText({ what: '仅据标题，没有补充。', market: '影响日元与日本利率。', judgement: '偏空；等下一步动作。' } as never, 'zh-CN')
    expect(text).not.toContain('发生了什么')
  })

  it('keeps the title and the source on separate lines', () => {
    const text = renderNewsInterpretationText({
      title: '日银总裁：物价与 2% 目标一致 Binance Square',
      what: '日银总裁称物价与 2% 目标一致。', market: '影响日元。', judgement: '偏空。',
      sourceLabel: 'Binance Square'
    } as never, 'zh-CN')
    const first = text.split('\n')[0]!
    expect(first).toBe('刚刚收到消息：日银总裁：物价与 2% 目标一致')
    expect(text.split('\n')[1]).toBe('Binance Square')
  })
})

it('cuts the judgement at a sentence mark instead of mid-word', () => {
  const text = renderNewsInterpretationText({
    what: 'x', market: '影响现货。',
    judgement: '偏空，强度 3/5。如果日本央行下一次会议明确不再收紧，或核心通胀回落到 2% 以下，这个判断就不成立。'
  } as never, 'zh-CN')
  const judged = text.split('我的判断\n')[1]!.split('\n')[0]!
  expect(judged.length).toBeLessThanOrEqual(NEWS_JUDGEMENT_MAX_CHARACTERS)
  // 收在标点上：不许出现「或核」这种把词切两半的尾巴。
  expect(/[。；，、]$/u.test(judged)).toBe(true)
})
