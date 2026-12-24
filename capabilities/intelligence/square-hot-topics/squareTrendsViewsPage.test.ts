// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { classifySquareTrends } from './squareTrendsPayload'
import {
  isSquareHotTopicsRowReady,
  SQUARE_HOT_TOPICS_EXTRACT_SCRIPT,
  SQUARE_HOT_TOPICS_WAIT_SCRIPT
} from './squareHotTopicsCollector'

/**
 * 2026-12-24 真实中文页形状（平台无头读口实测）：每行仍是 `<a href="/zh-CN/square/hashtag/…">`，
 * 但读数字样从「958 人讨论中」改成「990,412 次浏览」，行里还出现多组币种/涨跌与「热」标签。
 *
 * 两条判据在这里钉死：等待条件要认现行「次浏览」字样（否则永远 wait-timeout）；
 * 取值与解析按行各拿各的浏览数，不借相邻行。
 */
const ROWS = [
  { topic: '币安2026年度回顾', count: '990,412', coins: [] as Array<[string, string]>, hot: true },
  { topic: '比特币站上4.8万美元，山寨币同步回暖', count: '75,772', coins: [['BTC', '+3.43%'], ['ETH', '+3.73%'], ['ZEC', '+4.93%']] },
  { topic: '美国11月核心PCE年率3.4%，1月加息预期仍强', count: '214,312', coins: [['BTC', '+3.43%']] },
  { topic: '标普下调英伟达信用评级至AA-，展望维持负面', count: '86,528', coins: [['NVDA', '+4.12%'], ['NVDAB', '+4.17%']] },
  { topic: '约120亿美元比特币期权圣诞交割，对冲调整会放大波动吗？', count: '542,819', coins: [['BTC', '+3.43%']] },
  { topic: 'Anthropic发布加密货币抗量子研究，肯定ZEC密码学设计', count: '336,669', coins: [['ZEC', '+5.35%']] },
  { topic: '据报道21Shares与ProShares将关闭八只美国加密ETF', count: '10,486', coins: [['HYPE', '+4.81%'], ['SUI', '+3.72%'], ['DOGE', '+2.50%']] },
  { topic: '俄罗斯央行要求银行打击USDT现金兑换套利', count: '5,848', coins: [] },
  { topic: 'VVV短时突破34美元创历史新高', count: '8,808', coins: [['VVV', '+12.83%']] },
  { topic: '后量子时代，如何保障资产安全?', count: '733,863', coins: [['ZEC', '+5.35%'], ['BTC', '+3.43%'], ['ETH', '+3.73%']] }
]

const COUNTS = ROWS.map((row) => Number(row.count.replace(/,/g, '')))

function anchorHtml(row: (typeof ROWS)[number], index: number): string {
  const rank = index + 1
  const coins = row.coins.length === 0
    ? ''
    : `<div class="gap-2 css-1xuen3r">${row.coins.map(([symbol, change]) =>
        `<div class="css-3g9ld4"><div data-bn-type="text" class="css-1ajtu8s">${symbol}</div><div data-bn-type="text" class="css-1qhsfgf">${change}</div></div>`
      ).join('')}</div>`
  return `<a href="/zh-CN/square/hashtag/${encodeURIComponent(row.topic)}">` +
    '<div class="css-nbeeab">' +
      `<div class="css-o11w1r"><div data-bn-type="text" class="css-h6537q">${rank}</div></div>` +
      '<div class="css-17lbspg">' +
        `<div class="css-m2do4k"><span data-bn-type="text" class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap css-dg5pw8">#${row.topic}</span>` +
        `${row.hot === true ? '<span data-bn-type="text" class="shrink-0 whitespace-nowrap css-fjm681">热</span>' : ''}</div>` +
        coins +
      '</div>' +
      `<div class="css-ke5ir5"><div data-bn-type="text" class="css-7g4hlk">${row.count} 次浏览</div></div>` +
    '</div></a>'
}

const PAGE_LIST_HTML = `<div class="css-vurnku">${ROWS.map(anchorHtml).join('')}</div>`

function pageReady(html: string): boolean {
  document.body.innerHTML = html
  return Boolean(new Function(`return ${SQUARE_HOT_TOPICS_WAIT_SCRIPT}`)())
}

function extract(html: string): unknown {
  document.body.innerHTML = html
  return new Function(`return ${SQUARE_HOT_TOPICS_EXTRACT_SCRIPT}`)()
}

describe('2026-12-24 真实中文页：读数改成「次浏览」', () => {
  it('等待条件与纯函数都认现行「次浏览」字样', () => {
    expect(pageReady(PAGE_LIST_HTML)).toBe(true)
    expect(isSquareHotTopicsRowReady({
      href: '/zh-CN/square/hashtag/x',
      rowText: '1#币安2026年度回顾 热 990,412 次浏览'
    })).toBe(true)
  })

  it('旧文案「人讨论中 / Discussing」仍然认（同一份判据不倒退）', () => {
    expect(isSquareHotTopicsRowReady({ href: '/zh-CN/square/hashtag/x', rowText: '1#X 958 人讨论中' })).toBe(true)
    expect(isSquareHotTopicsRowReady({ href: '/en/square/hashtag/X', rowText: '1#X BTC -0.99% 838 Discussing' })).toBe(true)
  })

  it('十行各取自己的浏览数，按行decode话题名，不借第一行', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract(PAGE_LIST_HTML) })
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows).toHaveLength(10)
    expect(read.rows.map((row) => row.discussingCount)).toEqual(COUNTS)
    expect(new Set(read.rows.map((row) => row.discussingCount)).size).toBe(10)
    expect(read.rows[0]).toMatchObject({ rank: 1, topicTag: '#币安2026年度回顾' })
    expect(read.rows[4]).toMatchObject({ rank: 5, topicTag: '#约120亿美元比特币期权圣诞交割，对冲调整会放大波动吗？' })
    expect(read.rows[9]).toMatchObject({ rank: 10, topicTag: '#后量子时代，如何保障资产安全?' })
  })

  it('多组币种/涨跌按行取第一组，没币种的行缺席（不借相邻行）', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract(PAGE_LIST_HTML) })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[1]).toMatchObject({ coinSymbol: 'BTC', coinChange: '+3.43%' })
    expect(read.rows[3]).toMatchObject({ coinSymbol: 'NVDA', coinChange: '+4.12%' })
    expect(read.rows[8]).toMatchObject({ coinSymbol: 'VVV', coinChange: '+12.83%' })
    for (const index of [0, 7]) {
      expect(read.rows[index]!.coinSymbol, `rank ${index + 1} 不该有币种`).toBeUndefined()
      expect(read.rows[index]!.coinChange, `rank ${index + 1} 不该有涨跌`).toBeUndefined()
    }
  })
})
