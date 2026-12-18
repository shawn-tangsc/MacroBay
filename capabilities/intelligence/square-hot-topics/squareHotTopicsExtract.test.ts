// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { classifySquareTrends } from './squareTrendsPayload'
import {
  SQUARE_HOT_TOPICS_EXTRACT_SCRIPT,
  SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION,
  SQUARE_HOT_TOPICS_WAIT_SCRIPT
} from './squareHotTopicsCollector'

/**
 * 2026-12-07 第二次/第三次事故回归：行作用域两次漂移，第三次是币种取不到。
 *
 * 真实中文页的当前结构（Chief 2026-12-07 实测）：每一行是一个 wrapper，话题链接只含
 * 排名/话题/讨论数；币种与涨跌在**链接的兄弟节点**里（div > 两个 data-bn-type="text"）。
 * 一行只有部分行带币种——不是第一行固定有；实测十行里只有 rank 3 带 BTC +5.98%。
 *
 * 两条判据：十行讨论数各是各的；只有 rank 3 有币种，其余九行必须缺席（null，不借别人的）。
 */
const ROWS = [
  { topic: '美联储12月议息临近，市场押注明年降息节奏', count: 28 },
  { topic: 'BTC逢低买盘反弹至47127美元，短线情绪回暖', count: 233 },
  { topic: '量子威胁下比特币波动剧烈，底部何时出现？', count: 1863, coin: ['BTC', '+5.98%'] },
  { topic: 'Arbitrum联创称过早迁移后量子钱包或降安全性', count: 87 },
  { topic: 'BTC升破47000美元日内涨超9%', count: 65 },
  { topic: 'ZEC后量子签名拟数周内上线', count: 71 },
  { topic: '司法部长称不清楚黄仁勋是否获赦免', count: 21 },
  { topic: 'M等代币下周解锁，解锁价值近3000万美元', count: 69 },
  { topic: '传2500万美元可破解椭圆曲线密钥遭质疑', count: 94 },
  { topic: 'Anthropic与OpenAI联合声明：密码学漏洞无即时威胁', count: 704 }
]

const TEN_ROWS_HTML = `<div class="trends">${ROWS.map((row, index) => {
  const rank = index + 1
  const count = row.count.toLocaleString('en-US')
  const coin = row.coin
    ? `<div class="coin"><div data-bn-type="text">${row.coin[0]}</div><div data-bn-type="text">${row.coin[1]}</div></div>`
    : ''
  return `<div class="trend-row"><a href="/zh-CN/square/hashtag/${encodeURIComponent(row.topic)}">${rank}<span>#${row.topic}</span><span>${count} 人讨论中</span></a>${coin}</div>`
}).join('')}</div>`

function extract(): unknown {
  document.body.innerHTML = TEN_ROWS_HTML
  return new Function(`return ${SQUARE_HOT_TOPICS_EXTRACT_SCRIPT}`)()
}

describe('取值脚本的行作用域与币种（2026-12-07 实测结构）', () => {
  it('十行各取自己的讨论数，互不相同；不借第一行', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract() })
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows).toHaveLength(10)
    expect(read.rows.map((row) => row.discussingCount)).toEqual(ROWS.map((row) => row.count))
    expect(new Set(read.rows.map((row) => row.discussingCount)).size).toBe(10)
  })

  it('只有 rank 3 带币种；其余九行 coinSymbol/coinChange 缺席', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract() })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[2]).toMatchObject({ coinSymbol: 'BTC', coinChange: '+5.98%' })
    for (const index of [0, 1, 3, 4, 5, 6, 7, 8, 9]) {
      expect(read.rows[index]!.coinSymbol, `rank ${index + 1} 不该有币种`).toBeUndefined()
      expect(read.rows[index]!.coinChange, `rank ${index + 1} 不该有涨跌`).toBeUndefined()
    }
  })
})

describe('行作用域只留一份（同一 bug 第二次：判据复制成两份）', () => {
  it('就绪判定与取值引用同一段导出表达式', () => {
    expect(SQUARE_HOT_TOPICS_WAIT_SCRIPT).toContain(SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION)
    expect(SQUARE_HOT_TOPICS_EXTRACT_SCRIPT).toContain(SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION)
  })

  it('取值脚本里没有自写的祖先查找：没有 closest(、没有第二份循环、没有 ownRowOf', () => {
    expect(SQUARE_HOT_TOPICS_EXTRACT_SCRIPT).not.toMatch(/closest\(/)
    expect(SQUARE_HOT_TOPICS_EXTRACT_SCRIPT).not.toContain('ownRowOf')
    expect(SQUARE_HOT_TOPICS_EXTRACT_SCRIPT.match(/for \(let depth/g) ?? []).toHaveLength(1)
    expect(SQUARE_HOT_TOPICS_WAIT_SCRIPT.match(/for \(let depth/g) ?? []).toHaveLength(1)
  })
})
