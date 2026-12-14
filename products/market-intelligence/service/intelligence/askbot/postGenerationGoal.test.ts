import { describe, expect, it } from 'vitest'

import { goalOf } from './postGenerationGoal'

/**
 * 群开场词里必须写清「每一棒交完自己叫下一棒」（2026-12-15 真机）。
 *
 * 病根：写手交完「三候选」就在群里说「墨鳞 · 观点评论 做完了」，后面没人被叫醒，整条链停在那一棒。
 * 运行时只认交付、不代劳叫下一棒；开场没写这一句，谁也想不到要去派。
 */
const material = {
  itemId: 'item-binance-square-news:1',
  title: '某条新闻',
  body: '正文。',
  publishedAt: '2026-12-15T00:00:00.000Z',
  url: 'https://example.com/a'
}

const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '没有 item id', text: '' }

const goal = (): string => goalOf(material, { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }, judgement, undefined, '2026-12-15T00:00:00.000Z')

describe('群开场词：交接必须写进任务卡', () => {
  it('写明用 delegate_work 叫下一棒，并说明只 @ 叫不醒人', () => {
    const text = goal()
    expect(text).toContain('每一棒交完都必须自己叫下一棒')
    expect(text).toContain('delegate_work')
    expect(text).toContain('只 @ 不算')
    expect(text).toContain('已交：<我交了什么>，请 <下一棒完整名> <要什么>')
  })

  it('把整条接力顺序按名字列出来，换人才叫', () => {
    const text = goal()
    expect(text).toContain('换人就叫、不换人不叫')
    for (const name of ['巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 观点评论']) expect(text).toContain(name)
    // 关键一跳：写手三候选之后是巳蛇选观点，不许漏。
    expect(text).toContain('墨鳞 · 观点评论 三候选 → 巳蛇 · 新闻编辑部 选观点')
  })

  it('时效判据要的两个时间都在（事件时间与现在）', () => {
    const text = goal()
    expect(text).toContain('素材发布时间：')
    expect(text).toContain('事件发生时间：')
    expect(text).toContain('现在：2026-12-15T00:00:00.000Z')
  })
})
