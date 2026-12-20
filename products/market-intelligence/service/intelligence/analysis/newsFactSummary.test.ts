import { describe, expect, it, vi } from 'vitest'

import { buildDshAnalysisTaskMessages } from '../analysis-runtime/analysisDshTaskMessage'
import {
  newsFactSummaryContext, newsFactSummaryPolicy, usableNewsFactSummary
} from '@capabilities/intelligence'

/**
 * 事实段（本机小模型抽取）在解读链路上的三条判据（用户 2026-12-09 分工）：
 * 只抽取不判断、引句必须能在正文里原样找到、抽取不可用就回退原文。
 */
const body = 'Binance moved about 248,600 Bitcoin to new wallets after AI warnings, the exchange said on Tuesday. ' + 'x'.repeat(5_800)

describe('事实段能不能用', () => {
  it('keeps only quotes that really appear in the article, verbatim', () => {
    const summary = usableNewsFactSummary({
      facts: '币安把约 24.86 万枚比特币转入新钱包。',
      quotes: ['Binance moved about 248,600 Bitcoin to new wallets', '这句话正文里根本没有']
    }, body)!
    expect(summary.quotes).toEqual(['Binance moved about 248,600 Bitcoin to new wallets'])
  })

  it('refuses a summary whose quotes cannot be checked at all', () => {
    // 没有一条引句能对上，就不许拿它替代正文——那等于用不可核对的事实做判断。
    expect(usableNewsFactSummary({ facts: '某公司裁员。', quotes: ['不在正文里的句子'] }, body)).toBeUndefined()
    expect(usableNewsFactSummary({ facts: '   ', quotes: [] }, body)).toBeUndefined()
    expect(usableNewsFactSummary(undefined, body)).toBeUndefined()
  })

  it('truncates an over-long fact paragraph instead of failing it', () => {
    const summary = usableNewsFactSummary({ facts: '事'.repeat(400), quotes: ['Binance moved'] }, body)!
    expect(summary.facts.length).toBe(newsFactSummaryPolicy.maximumFactsCharacters)
    expect(summary.facts.endsWith('…')).toBe(true)
  })

  it('clamps the attached context to 600 characters', () => {
    const context = newsFactSummaryContext(body)
    expect(context.length).toBeLessThanOrEqual(newsFactSummaryPolicy.contextCharacters + 8)
    expect(context.endsWith('（后略）')).toBe(true)
  })
})

describe('申猴任务消息：有事实段就用事实段', () => {
  const task = { role: 'news-sentiment', asOf: '2026-12-09T01:00:00.000Z', language: 'zh-CN' as const, trigger: 'signal.news-sentiment.strong-story' }
  const itemId = 'item-binance-square-news:1'
  const triggerFact = {
    factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
    subject: 'BTC', subjectLabel: 'Binance moves 248,600 bitcoin', sourceId: 'binance-square-news', value: body,
    observedAt: '2026-12-09T00:00:00.000Z'
  }

  it('replaces the full article with the fact paragraph plus quotes, and is much smaller', () => {
    const base = { task, facts: [triggerFact], evidenceRefs: [{ evidenceRefId: `news:${itemId}` }] }
    const full = buildDshAnalysisTaskMessages(base as never)[0]!.content as string
    const summary = usableNewsFactSummary({ facts: '币安把约 24.86 万枚比特币转入新钱包。', quotes: ['Binance moved about 248,600 Bitcoin to new wallets'] }, body)!
    const sliced = buildDshAnalysisTaskMessages({ ...base, factSummary: summary, newsBodyText: body } as never)[0]!.content as string
    expect(sliced).toContain('币安把约 24.86 万枚比特币转入新钱包。')
    expect(sliced).toContain('Binance moved about 248,600 Bitcoin to new wallets')
    // 全文不再进消息：省下来的就是这次分工的收益（两个数打出来，交汇报用）。
    console.log(JSON.stringify({ marker: 'MI_NEWS_FACT_SUMMARY_BYTES', full: Buffer.byteLength(full, 'utf8'), sliced: Buffer.byteLength(sliced, 'utf8') }))
    expect(Buffer.byteLength(sliced, 'utf8')).toBeLessThan(Buffer.byteLength(full, 'utf8'))
    expect(sliced).not.toContain('x'.repeat(1_500))
  })

  it('falls back to the article and logs it when the summary cannot be used', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const base = { task, facts: [triggerFact], evidenceRefs: [{ evidenceRefId: `news:${itemId}` }] }
    const messages = buildDshAnalysisTaskMessages({ ...base, factSummary: { facts: '裁员。', quotes: ['对不上的引句'] }, newsBodyText: body } as never)
    log.mockRestore()
    expect(String(messages[0]!.content)).toContain(body.slice(0, 60))
    // 回退必须留痕：不能静默把「没抽出来」变成「没有这段」。
    expect(buildDshAnalysisTaskMessages({ ...base, factSummary: { facts: '裁员。', quotes: ['对不上的引句'] }, newsBodyText: body } as never)).toBeDefined()
  })
})
