import { describe, expect, it } from 'vitest'

import type { DailyDigestContent } from './newsDailyDigest'
import {
  newsDailyDigestTemplates,
  renderNewsDailyDigest,
  truncateDailyDigestSummary
} from './newsDailyDigestSentences'

const content: DailyDigestContent = {
  news: [
    { itemId: 'n1', title: '美联储全票加息 25 基点，明年或再加息两次', sourceName: '美联储新闻稿' },
    { itemId: 'n2', title: 'BTC ETF 单日净流入创新高', sourceName: 'CoinDesk' }
  ],
  hotTopics: [
    { slug: 'fed', tag: '#美联储全票加息25基点', rank: 1, views: 990412, reason: '重要性高、市场影响明确、处在上升期' },
    { slug: 'etf', tag: '#BTCETF流入', rank: 3 }
  ],
  bloggerViews: [
    { statusId: 'p1', handle: 'hasufl', summary: '利率路径仍是市场主线' },
    { statusId: 'p2', handle: '@ki_young_ju', summary: 'ETF 流入值得继续跟踪' }
  ]
}

describe('每日申猴情报摘要成品句', () => {
  it('中文：三组固定顺序、每组从 1 起、组间空一行、浏览数千分位、无浏览数省略该段', () => {
    expect(renderNewsDailyDigest(content, 'zh-CN')).toEqual({
      title: '🐵 申猴 · 今日情报摘要',
      reason: '这是今天申猴情报的小结。',
      reasonKind: 'internal',
      body: [
        '今日要闻',
        '1. 美联储全票加息 25 基点，明年或再加息两次 · 美联储新闻稿',
        '2. BTC ETF 单日净流入创新高 · CoinDesk',
        '',
        '今日热点',
        '1. #美联储全票加息25基点（第1 · 浏览 990,412）：重要性高、市场影响明确、处在上升期',
        '2. #BTCETF流入（第3）',
        '',
        '博主观点',
        '1. @hasufl：利率路径仍是市场主线',
        '2. @ki_young_ju：ETF 流入值得继续跟踪'
      ].join('\n')
    })
  })

  it('英文：逐字模板（组标题/括号/理由冒号）与中文数据原样', () => {
    expect(renderNewsDailyDigest(content, 'en-US')).toEqual({
      title: "🐵 Monkey · Today's intelligence digest",
      reason: "A short roundup of today's intelligence from Monkey.",
      reasonKind: 'internal',
      body: [
        "Today's key news",
        '1. 美联储全票加息 25 基点，明年或再加息两次 · 美联储新闻稿',
        '2. BTC ETF 单日净流入创新高 · CoinDesk',
        '',
        'Hot topics today',
        '1. #美联储全票加息25基点 (No. 1 · 990,412 views): 重要性高、市场影响明确、处在上升期',
        '2. #BTCETF流入 (No. 3)',
        '',
        'Blogger views',
        '1. @hasufl: 利率路径仍是市场主线',
        '2. @ki_young_ju: ETF 流入值得继续跟踪'
      ].join('\n')
    })
  })

  it('无内容组不出现；三组都空返回 undefined（不发空摘要）', () => {
    expect(renderNewsDailyDigest({ news: [], hotTopics: [content.hotTopics[1]!], bloggerViews: [] }, 'zh-CN')).toEqual({
      title: '🐵 申猴 · 今日情报摘要',
      reason: '这是今天申猴情报的小结。',
      reasonKind: 'internal',
      body: '今日热点\n1. #BTCETF流入（第3）'
    })
    expect(renderNewsDailyDigest({ news: [], hotTopics: [], bloggerViews: [] }, 'zh-CN')).toBeUndefined()
  })

  it('一句话最多 60 字，超出加 …；已截断的串再渲染不变', () => {
    const long = '字'.repeat(61)
    expect(truncateDailyDigestSummary(long)).toBe(`${'字'.repeat(60)}…`)
    expect(truncateDailyDigestSummary('字'.repeat(60))).toBe('字'.repeat(60))
    const rendered = renderNewsDailyDigest({
      news: [],
      hotTopics: [],
      bloggerViews: [{ statusId: 'p', handle: 'a', summary: long }]
    }, 'zh-CN')
    expect(rendered?.body).toBe(`博主观点\n1. @a：${'字'.repeat(60)}…`)
  })

  it('文案终审值与产品 PRD §3.6 一致（title/reason 中英）', () => {
    expect(newsDailyDigestTemplates['zh-CN'].title).toBe('🐵 申猴 · 今日情报摘要')
    expect(newsDailyDigestTemplates['en-US'].title).toBe("🐵 Monkey · Today's intelligence digest")
    expect(newsDailyDigestTemplates['zh-CN'].reason).toBe('这是今天申猴情报的小结。')
    expect(newsDailyDigestTemplates['en-US'].reason).toBe("A short roundup of today's intelligence from Monkey.")
  })
})
