import { describe, expect, it } from 'vitest'

import { classifySquareTrends, looksLikeChallengePage, normalizeDiscussingCount, type SquarePageSnapshot } from './squareTrendsPayload'

/**
 * 解析侧的三种失败方向（Chief 2026-12-06 给的验收）：**真实 DOM fixture**，不是编出来的形状。
 *
 * 取数必须真浏览器这一条另说；这里只钉「页面交过来之后」的判断——因为三类失败在这里分，
 * 而且**一行都解析不出来时必须给原因，不许返回空数组**（空数组会被上游画成「今天没有热门话题」）。
 */

/**
 * 今天实测的真实形状：脚本交回来的是**每一行自己的**两段文本（链接文本 + 该行卡片文本）。
 * 读数的取法在 `squareTrendsPayload` 里，可单独跑红。
 */
const REAL_ROWS = [
  {
    href: 'https://www.binance.com/en/square/hashtag/WhenWillBTCBottomAmidQuantumFears',
    anchorText: '#WhenWillBTCBottomAmidQuantumFears',
    rowText: '#WhenWillBTCBottomAmidQuantumFears BTC -0.99% 838 Discussing'
  },
  {
    href: 'https://www.binance.com/en/square/hashtag/WillBTCSecurityConcernsEaseAfterAIStatement',
    anchorText: '#WillBTCSecurityConcernsEaseAfterAIStatement',
    rowText: '#WillBTCSecurityConcernsEaseAfterAIStatement 343 Discussing'
  },
  {
    href: 'https://www.binance.com/en/square/hashtag/Nvidia10QDelayMayFuelTechStockVolatility',
    anchorText: '#Nvidia10QDelayMayFuelTechStockVolatility',
    // 这一行页面没给币种、也没给讨论数：两项都必须缺席，不许借第一行的。
    rowText: '#Nvidia10QDelayMayFuelTechStockVolatility'
  }
]

const page = (overrides: Partial<SquarePageSnapshot> = {}): SquarePageSnapshot => ({
  title: 'Binance Square | Trends',
  bodyText: 'Trends\n1 #WhenWillBTCBottomAmidQuantumFears\n838 Discussing',
  rows: REAL_ROWS,
  ...overrides
})

describe('classifySquareTrends', () => {
  it('reads the real page shape, and keeps a missing discussion count missing', () => {
    const read = classifySquareTrends(page())
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows).toHaveLength(3)
    expect(read.rows[0]).toEqual({
      rank: 1,
      topicTag: '#WhenWillBTCBottomAmidQuantumFears',
      topicUrl: 'https://www.binance.com/en/square/hashtag/WhenWillBTCBottomAmidQuantumFears',
      coinSymbol: 'BTC',
      coinChange: '-0.99%',
      discussingCount: 838
    })
    // 第 2 行没有币种 → 字段缺席；第 3 行没有讨论数 → 同样缺席，不是 0。
    expect(read.rows[1]!.coinSymbol).toBeUndefined()
    expect(read.rows[1]!.discussingCount).toBe(343)
    expect(read.rows[2]!.discussingCount).toBeUndefined()
  })

  it('names a WAF challenge page instead of reporting an empty list', () => {
    // 挑战页在真浏览器里是一份正常渲染的占位页：标题与正文明说「确认你是人」。
    const read = classifySquareTrends(page({
      title: 'Just a moment...',
      bodyText: "www.binance.com\nChecking your browser before accessing\nLet's confirm you are human",
      rows: []
    }))
    expect(read).toEqual({ state: 'failure', reason: 'waf-blocked' })
    expect(looksLikeChallengePage({ title: 'Just a moment...', bodyText: '' })).toBe(true)
  })

  it('reports parse-empty when the DOM yielded no rows at all', () => {
    expect(classifySquareTrends(page({ rows: [] }))).toMatchObject({ state: 'failure', reason: 'parse-empty', detail: 'no-rows' })
    // 形状不对（不是数组）同样是「解析不出来」，不是「空榜单」。
    expect(classifySquareTrends(page({ rows: { items: [] } }))).toMatchObject({ state: 'failure', reason: 'parse-empty', detail: 'extract-failed' })
    // 有行但每一行都缺身份（没有 # 标签或没有链接）：一行都不算数。
    expect(classifySquareTrends(page({ rows: [{ href: 'https://x/not-a-hashtag', anchorText: 'no hash', rowText: '' }] })))
      .toMatchObject({ state: 'failure', reason: 'parse-empty' })
  })

  it('drops rows without an identity but keeps the valid ones', () => {
    const read = classifySquareTrends(page({
      rows: [REAL_ROWS[0], { href: '', anchorText: '', rowText: '' }, REAL_ROWS[2]]
    }))
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows.map((row) => row.topicTag)).toEqual([
      '#WhenWillBTCBottomAmidQuantumFears',
      '#Nvidia10QDelayMayFuelTechStockVolatility'
    ])
  })
})

describe('normalizeDiscussingCount', () => {
  it('reads the page wording, keeps zero as zero, and answers undefined when the page said nothing', () => {
    expect(normalizeDiscussingCount('3,866 Discussing')).toBe(3866)
    expect(normalizeDiscussingCount('0 Discussing')).toBe(0)
    expect(normalizeDiscussingCount(12)).toBe(12)
    expect(normalizeDiscussingCount(undefined)).toBeUndefined()
    expect(normalizeDiscussingCount('Discussing')).toBeUndefined()
  })
})
