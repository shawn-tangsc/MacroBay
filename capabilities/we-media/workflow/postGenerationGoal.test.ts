import { describe, expect, it } from 'vitest'

import { goalOf } from '@capabilities/we-media'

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
  it('派活只由发起者做：被派的人交完就停，越级派会被拒', () => {
    const text = goal()
    expect(text).toContain('派活只由本链的发起者做')
    expect(text).toContain('交完自己这一棒就**停**')
    expect(text).toContain('不许自己往下派')
  })

  it('发起者派下一棒时要说清「交给谁、要什么」，只 @ 不算', () => {
    const text = goal()
    expect(text).toContain('发起者收到回执后再派下一棒')
    expect(text).toContain('delegate_work')
    expect(text).toContain('只 @ 不算')
    expect(text).toContain('已交：<交了什么>，请 <下一位完整名> <要什么>')
  })

  it('顺序按「派一次、交一次」列出，关键一跳点明是巳蛇派写手', () => {
    const text = goal()
    for (const name of ['巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 观点评论']) expect(text).toContain(name)
    // 关键一跳：三候选由巳蛇派、写手交完就停，再由巳蛇去选观点（不是写手往下派）。
    expect(text).toContain('巳蛇 · 新闻编辑部 派 墨鳞 · 观点评论 三候选 → 墨鳞 · 观点评论 停 → 巳蛇 · 新闻编辑部 选观点')
  })

  it('时效判据要的两个时间都在（事件时间与现在）', () => {
    const text = goal()
    expect(text).toContain('素材发布时间：')
    expect(text).toContain('事件发生时间：')
    expect(text).toContain('现在：2026-12-15T00:00:00.000Z')
  })
})
