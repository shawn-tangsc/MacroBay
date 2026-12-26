import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { NewsAnalysisReadView } from '../../contracts/newsAnalysisRead'
import type { NewsSentimentItemDetail } from '../../contracts/newsSentimentUiContracts'
import { mapBazaarNewsDetail } from './bazaarLiveData'
import { NewsDetail } from './NewsDetail'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

const ITEM_ID = 'item-binance-square-news:402928597107969'

function detailOf(overrides: Partial<NewsSentimentItemDetail> = {}): NewsSentimentItemDetail {
  return {
    itemId: ITEM_ID,
    title: '英伟达相关消息',
    sourceId: 'binance-square-news',
    sourceName: '币安广场',
    url: 'https://www.binance.com/en/square/post/402928597107969',
    publishedAt: '2026-12-26T05:20:39.000Z',
    asOf: '2026-12-26T06:00:00.000Z',
    scoredAt: '2026-12-26T05:26:00.000Z',
    polarity: 'neutral',
    strength: 0,
    confidence: 0,
    symbols: [],
    reasonCode: 'admission-only',
    judgmentState: 'admission-only',
    promptVersion: 'news-admission-v1',
    engine: 'rules',
    caveats: [],
    bodyExcerpt: '',
    ...overrides
  }
}

function analysisWithScore(): NewsAnalysisReadView {
  return {
    state: 'available',
    detail: {
      why: {
        magnitude: 5,
        score: 17,
        s1: 3,
        s2: 2,
        s3: 1,
        s4: 2,
        s5: 3,
        s1Reason: '涉及大额金额',
        s2Reason: '影响 BTC 板块',
        s3Reason: '一次性事件',
        s4Reason: '不常见',
        s5Reason: '六小时内'
      },
      whatText: '英伟达相关消息的事实句',
      transmission: '影响 BTC 与 AI 板块',
      audienceText: '交易员'
    }
  }
}

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

function htmlOf(item: ReturnType<typeof mapBazaarNewsDetail>): string {
  return renderToStaticMarkup(createElement(NewsDetail, { item, resolveText: resolveZh, time: timeUtc }))
}

describe('新闻详情评分状态与分析结果同源（旧 admission-only 行 + 成功分析有分数）', () => {
  it('分析成功且有 S1–S5/量级分数：不再显示「仅完成收录，尚未评分」，评分与证据卡从分析结果展示', () => {
    const mapped = mapBazaarNewsDetail({ ...detailOf(), analysis: analysisWithScore() }, 'zh-CN')
    expect(mapped).toMatchObject({
      judgmentState: 'judged',
      scored: true,
      analyzed: true,
      analysisState: 'available',
      magnitude: 5,
      magnitudeScore: 17,
      s1: 3, s2: 2, s3: 1, s4: 2, s5: 3
    })
    const html = htmlOf(mapped)
    expect(html).not.toContain('仅完成收录，尚未评分')
    expect(html).not.toContain('页面不补分数')
    expect(html).toContain('为什么值得分析')
    expect(html).toContain('量级')
    expect(html).toContain('英伟达相关消息的事实句')
    expect(html).toContain('17')
  })

  it('分析成功但没有分数（只有事实/解读文字）：保留旧「仅完成收录，尚未评分」句，不造 0', () => {
    const analysis: NewsAnalysisReadView = {
      state: 'available',
      detail: { whatText: '只有事实句，没有评分', transmission: '只有传导，没有量级' }
    }
    const mapped = mapBazaarNewsDetail({ ...detailOf(), analysis }, 'zh-CN')
    expect(mapped).toMatchObject({
      judgmentState: 'admission-only',
      scored: false,
      magnitude: null,
      magnitudeScore: null,
      s1: null, s2: null, s3: null, s4: null, s5: null
    })
    expect(htmlOf(mapped)).toContain('仅完成收录，尚未评分')
  })

  it('旧仅收录无分析条目：保留现有句；不把缺数据当 0', () => {
    const mapped = mapBazaarNewsDetail({ ...detailOf(), analysis: { state: 'none' } }, 'zh-CN')
    expect(mapped).toMatchObject({
      judgmentState: 'admission-only',
      scored: false,
      magnitude: null,
      magnitudeScore: null,
      s1: null, s2: null, s3: null, s4: null, s5: null
    })
    const html = htmlOf(mapped)
    expect(html).toContain('仅完成收录，尚未评分')
    expect(html).not.toContain('为什么值得分析')
  })

  it('原有已评分行保持 judged；分析无分数不影响其既有评分状态；部分分数（只有量级）也按已评分且缺项不补 0', () => {
    const judged = mapBazaarNewsDetail({
      ...detailOf({ judgmentState: 'judged', promptVersion: 'news-analysis-v6', strength: 4, confidence: 3 }),
      analysis: { state: 'none' }
    }, 'zh-CN')
    expect(judged).toMatchObject({ judgmentState: 'judged', scored: true })
    expect(htmlOf(judged)).not.toContain('仅完成收录，尚未评分')

    const partial = mapBazaarNewsDetail({
      ...detailOf(),
      analysis: { state: 'available', detail: { why: { magnitude: 5 } } }
    }, 'zh-CN')
    expect(partial).toMatchObject({
      judgmentState: 'judged', scored: true, magnitude: 5,
      magnitudeScore: null, s1: null, s2: null, s3: null, s4: null, s5: null
    })
    expect(htmlOf(partial)).not.toContain('仅完成收录，尚未评分')
  })
})
