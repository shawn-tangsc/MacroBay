import { describe, expect, it } from 'vitest'

import { newsConclusionBodyOf, newsJudgementLineOf, newsWorkLogContentOf } from './newsWorkLogContent'

/**
 * 殿列表那三行（动作 / 对象 / 结果）的后两段（Chief 2026-12-11 拍）。
 *
 * 夹具用**申猴核到的那条真实记录**，不用手捏的理想值：真实 `reason_text` 自带「中性：」前缀，
 * 正是「方向写两遍」这个坑的来源。
 */
const REAL = {
  titleZh: '参议院即将在停摆期限前数小时审议资金法案',
  title: 'Senate to vote on funding bill hours before shutdown deadline',
  polarity: 'neutral' as const,
  strength: 3,
  reasonText: '中性：政府资金延续至3月19日但未通过全面拨款法案'
}

describe('殿行内容：对象 + 判定一句', () => {
  it('真实样本：object 是中文标题，summary 里方向只出现一次', () => {
    const content = newsWorkLogContentOf('item-binance-square-news:397762332201691', REAL)
    expect(content).toEqual({
      object: '参议院即将在停摆期限前数小时审议资金法案',
      summary: '中性 · 强度 3/5 · 政府资金延续至3月19日但未通过全面拨款法案'
    })
    // 2026-12-11 红测：reason_text 自带「中性：」，直接拼会写两遍。
    expect(content!.summary.split('中性').length - 1).toBe(1)
  })

  it('没有中文译文就用原文标题，不编、不回落成 id', () => {
    const content = newsWorkLogContentOf('item-a', { ...REAL, titleZh: undefined })
    expect(content?.object).toBe(REAL.title)
    expect(content?.object).not.toContain('item-a')
  })

  it('判定缺失 / 标题缺失 → 返回 undefined（写点据此不写这一行，不写空话）', () => {
    expect(newsWorkLogContentOf('item-a', undefined)).toBeUndefined()
    expect(newsWorkLogContentOf(undefined, REAL)).toBeUndefined()
    // 有标题但没极性/强度：拼不出判定那一句 → 整条 undefined，不许只写半行。
    expect(newsWorkLogContentOf('item-a', { title: REAL.title })).toBeUndefined()
    // 标题为空串也算缺失。
    expect(newsWorkLogContentOf('item-a', { ...REAL, titleZh: '   ', title: '' })).toBeUndefined()
  })

  it('结论缺失时只写方向与强度；结论自带方向词时剥掉前缀', () => {
    expect(newsJudgementLineOf({ polarity: 'bearish', strength: 4 })).toBe('偏空 · 强度 4/5')
    expect(newsConclusionBodyOf('偏空：ETF 连续净流出')).toBe('ETF 连续净流出')
    expect(newsConclusionBodyOf('偏空, ETF 连续净流出')).toBe('ETF 连续净流出')
    expect(newsConclusionBodyOf('   ')).toBeUndefined()
    // 方向/强度缺一：半个判定比没有更糟。
    expect(newsJudgementLineOf({ polarity: 'bearish' })).toBeUndefined()
  })
})
