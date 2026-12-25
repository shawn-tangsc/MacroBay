import { describe, expect, it } from 'vitest'

import {
  newsAnalysisPackOf,
  newsAnalysisPackToPromptInput,
  type NewsAnalysisPack
} from './newsAnalysisPack'
import { newsSingleShotMessages } from './newsInterpretationRounds'

const base = {
  language: 'zh-CN' as const,
  title: '币安把 24.8 万枚比特币转入新钱包',
  itemId: 'item-1',
  newsUrl: 'https://example.com/news/1',
  articleText: '据报道，币安将 24.8 万枚比特币转入新钱包。',
  triggerFactValue: 'bearish｜币安｜24.8 万枚 BTC 转入新钱包',
  factSummary: { facts: '币安转入 24.8 万枚比特币', quotes: ['24.8 万枚 BTC'] },
  eventTimeText: '2026-12-09 08:00',
  publishedAt: '2026-12-09T08:00:00.000Z',
  bodyMissing: false,
  readingsBlock: '本次可用的盘面读数如下：\nA. 指标 = 值',
  historyBackground: '【历史背景】同一事件报道过 1 次',
  interestTopics: ['BTC', 'ETF'],
  pool: ['BTC', 'ETH'],
  releaseCandidates: [{ releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-09T01:30:00.000Z' }]
}

describe('新闻 #84 原文包（纯内存视图）', () => {
  it('从既有题面输入组装，字段原样保留；不抓取不新增数据', () => {
    const pack = newsAnalysisPackOf({ ...base, runId: 'run-1', sourceUrl: 'https://example.com/src', sourceLabel: '来源 A' })
    expect(pack).toMatchObject({
      runId: 'run-1', itemId: 'item-1', title: base.title, newsUrl: base.newsUrl,
      sourceUrl: 'https://example.com/src', sourceLabel: '来源 A', publishedAt: base.publishedAt,
      articleText: base.articleText, triggerFactValue: base.triggerFactValue,
      factSummary: base.factSummary, eventTimeText: base.eventTimeText, bodyMissing: false,
      readingsBlock: base.readingsBlock, historyBackground: base.historyBackground,
      interestTopics: base.interestTopics, releaseCandidates: base.releaseCandidates,
      pool: base.pool, language: base.language
    })
    expect(newsAnalysisPackToPromptInput(pack)).toMatchObject({
      title: base.title, articleText: base.articleText, readingsBlock: base.readingsBlock,
      historyBackground: base.historyBackground, interestTopics: base.interestTopics,
      releaseCandidates: base.releaseCandidates, pool: base.pool
    })
    const missing: NewsAnalysisPack = newsAnalysisPackOf({ ...base, bodyMissing: true, articleText: undefined })
    expect(missing.bodyMissing).toBe(true)
    expect(missing.articleText).toBeUndefined()
  })

  it('由原题面输入生成的 system 明确写原文包/已给数据不重复读取，不要求自己调用工具核实', () => {
    const pack = newsAnalysisPackOf(base)
    const messages = newsSingleShotMessages(newsAnalysisPackToPromptInput(pack))
    const system = messages[0]!.content
    expect(system).toContain('原文包')
    expect(system).toContain('不要调用')
    expect(system).toContain('get_news_sentiment_item')
    expect(system).toContain('query_news_sentiment')
    expect(system).not.toContain('调用工具核实')
    expect(system).not.toContain('call a tool to verify')
    // 正文缺失仍由用户题面保留 web_fetch/web_search 三级兜底。
    const missingMessages = newsSingleShotMessages(newsAnalysisPackToPromptInput(newsAnalysisPackOf({
      ...base, bodyMissing: true, articleText: undefined
    })))
    expect(missingMessages[1]!.content).toContain('web_fetch')
    expect(missingMessages[1]!.content).toContain('web_search')
    expect(missingMessages[1]!.content).toContain('一次运行最多搜 1 次')
  })
})
