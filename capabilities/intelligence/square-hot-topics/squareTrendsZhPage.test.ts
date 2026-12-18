import { describe, expect, it } from 'vitest'

import { classifySquareTrends, type SquareRawRow } from './squareTrendsPayload'

/**
 * 中文站（`/zh-CN/square/trends`，用户 2026-12-06 定）的真实形状：
 * `#中文话题名` + `N 人讨论中`，链接是 `/zh-CN/square/hashtag/<URL 编码的话题名>`。
 *
 * 两条判据在这里钉死：
 * 1. 讨论数要认中文写法 `N 人讨论中`（只认英文会让十行恒缺讨论数）；
 * 2. 话题名从 slug **URL 解码**得到，中文与 `？％` 这类标点原样保留——不解码会印出 `%E9%87%8F…`。
 *
 * fixture 用这次实测的十行读数（958 / 453 / 348 / 64 / 72 / 57 / 140 / 66 / 137 / 109），
 * 只有第 1 行带币种与涨跌。
 */
const TOPICS = [
  '量子威胁下比特币波动剧烈，底部何时出现？',
  'Anthropic与OpenAI联合声明：密码学漏洞无即时威胁',
  '英伟达延迟提交10-Q财报，科技股波动或加剧',
  'BTC抗量子交易现身四大矿池区块',
  '美联储12月降息概率升至87％',
  '某交易所暂停充提，称正在排查',
  '巨鲸地址转入交易所，规模超预期',
  'ETF连续四日净流出，累计超6.8亿美元',
  '稳定币总市值小幅回落',
  '矿业公司宣布新一轮算力扩张'
]
const COUNTS = [958, 453, 348, 64, 72, 57, 140, 66, 137, 109]

function rawRows(): SquareRawRow[] {
  return TOPICS.map((topic, index) => ({
    href: `https://www.binance.com/zh-CN/square/hashtag/${encodeURIComponent(topic)}`,
    anchorText: `#${topic}`,
    rowText: index === 0
      ? `#${topic} BTC +0.37% ${COUNTS[index]} 人讨论中`
      : `#${topic} ${COUNTS[index]} 人讨论中`
  }))
}

describe('中文站解析', () => {
  it('reads ten different Chinese counts, not one value copied across rows', () => {
    const read = classifySquareTrends({ title: '币安广场', bodyText: '', rows: rawRows() })
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows.map((row) => row.discussingCount)).toEqual(COUNTS)
    expect(new Set(read.rows.map((row) => row.discussingCount)).size).toBe(10)
  })

  it('takes the topic name from the URL-encoded slug and keeps the Chinese text and punctuation intact', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: rawRows() })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows.map((row) => row.topicTag)).toEqual(TOPICS.map((topic) => `#${topic}`))
    // 不解码会印成 `%E9%87%8F…`；`？` 与全角 `％` 也必须原样留下。
    expect(read.rows[0]!.topicTag).toContain('？')
    expect(read.rows[4]!.topicTag).toContain('％')
    for (const row of read.rows) expect(row.topicTag).not.toContain('%E')
  })

  it('keeps the coin only on the row that carries it', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: rawRows() })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[0]).toMatchObject({ coinSymbol: 'BTC', coinChange: '+0.37%' })
    for (const row of read.rows.slice(1)) expect(row.coinSymbol).toBeUndefined()
  })

  it('still reads the English page wording, so one parser serves both sites', () => {
    const read = classifySquareTrends({
      title: '', bodyText: '',
      rows: [{ href: 'https://www.binance.com/en/square/hashtag/BTCBottom', anchorText: '#BTCBottom', rowText: '#BTCBottom BTC -0.99% 838 Discussing' }]
    })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[0]).toMatchObject({ discussingCount: 838, coinSymbol: 'BTC', coinChange: '-0.99%' })
  })
})
