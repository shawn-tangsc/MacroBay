import { describe, expect, it } from 'vitest'

import { classifySquareTrends, type SquareRawRow } from './squareTrendsPayload'

/**
 * 2026-12-06 事故的回归：真库十行讨论数全是 838、币种全是 BTC、话题名后粘着数字。
 *
 * 原因不在阈值，而在**取值的作用域**：脚本把整张列表容器的文本当成每一行的文本。
 * 现在脚本只交「这一行自己的 rowText」，判据全部在这一层可测：给十行各自的文本，就必须得到
 * 十个各不相同的读数；某行没有读出币种/讨论数，它就没有——不借第一行的值。
 *
 * fixture 用的是**这次真实页面的读数**（Chief 从库里抄的十行：838 / 345 / 859 / 3866 / 1496 /
 * 125 / 2184 / 79 / 271 / 0），只有第 1 行带 `BTC -0.99%`。
 */
const SLUGS = [
  'WhenWillBTCBottomAmidQuantumFears',
  'WillBTCSecurityConcernsEaseAfterAIStatement',
  'Nvidia10QDelayMayFuelTechStockVolatility',
  'CryptoQuantumPlansMayEaseSecurityConcerns',
  'BTCFallsTo42KAmidOpenAICryptographyClaims',
  'PotentialSatoshiLinkedWalletMoves50DormantBTC',
  'CanUSJobLossesLiftStocksAndBTC',
  'CryptoCrashRenewsAISecurityFears',
  'EthereumToLaunchThreeQuantumResistantDevnets',
  'GeminiFormalizes28KMathPapers'
]

/** 页面上的讨论数（真值，不是同一个数）。 */
const COUNTS = ['838', '345', '859', '3,866', '1,496', '125', '2,184', '79', '271', '0']

function rawRows(): SquareRawRow[] {
  return SLUGS.map((slug, index) => ({
    href: `https://www.binance.com/en/square/hashtag/${slug}`,
    // 链接自己的文本只含话题名：页面把读数放在旁边的节点里。
    anchorText: `#${slug}`,
    // 这一行自己的卡片文本：讨论数各是各的；只有第 1 行带币种与涨跌。
    rowText: index === 0 ? `#${slug} BTC -0.99% ${COUNTS[index]} Discussing` : `#${slug} ${COUNTS[index]} Discussing`
  }))
}

const page = (rows: readonly unknown[]) => ({ title: 'Binance Square | Trends', bodyText: 'Trends', rows })

describe('square-hot-topics 解析：每一行只吃自己的读数（2026-12-06 事故回归）', () => {
  it('keeps ten different discussion counts instead of copying the first row', () => {
    const read = classifySquareTrends(page(rawRows()))
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows).toHaveLength(10)
    expect(read.rows.map((row) => row.discussingCount)).toEqual([838, 345, 859, 3866, 1496, 125, 2184, 79, 271, 0])
    // 逐行互不相同：任何「一次取值套全表」的写法都会让这里变成十个相同的数。
    expect(new Set(read.rows.map((row) => row.discussingCount)).size).toBe(10)
  })

  it('takes the topic name from the link itself, never with a number or a coin glued on', () => {
    const read = classifySquareTrends(page(rawRows()))
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows.map((row) => row.topicTag)).toEqual(SLUGS.map((slug) => `#${slug}`))
    for (const row of read.rows) {
      expect(row.topicTag.startsWith('#')).toBe(true)
      // 事故形状：`#…FearsBTC-838`、`#…Papers0`——结尾绝不许是数字。
      expect(/\d$/u.test(row.topicTag), `${row.topicTag} 以数字结尾`).toBe(false)
      expect(row.topicTag).not.toContain('Discussing')
    }
  })

  it('keeps the coin only where that row carries one, and leaves the rest missing (not the first row’s)', () => {
    const read = classifySquareTrends(page(rawRows()))
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[0]).toMatchObject({ coinSymbol: 'BTC', coinChange: '-0.99%' })
    for (const row of read.rows.slice(1)) {
      expect(row.coinSymbol).toBeUndefined()
      expect(row.coinChange).toBeUndefined()
    }
  })

  it('drops a row whose readings are glued into the name instead of inventing one', () => {
    // 事故里那种 `#…Concerns3,866` 的形状：slug 仍然拿到干净的名字，读数是该行自己的。
    const read = classifySquareTrends(page([
      { href: 'https://www.binance.com/en/square/hashtag/CryptoQuantumPlansMayEaseSecurityConcerns', anchorText: '#CryptoQuantumPlansMayEaseSecurityConcerns3,866', rowText: '#CryptoQuantumPlansMayEaseSecurityConcerns3,866 3,866 Discussing' }
    ]))
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[0]!.topicTag).toBe('#CryptoQuantumPlansMayEaseSecurityConcerns')
    expect(read.rows[0]!.discussingCount).toBe(3866)
  })
})
