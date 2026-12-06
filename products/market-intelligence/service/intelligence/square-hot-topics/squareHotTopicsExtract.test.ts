// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { classifySquareTrends } from './squareTrendsPayload'
import {
  SQUARE_HOT_TOPICS_EXTRACT_SCRIPT,
  SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION,
  SQUARE_HOT_TOPICS_WAIT_SCRIPT
} from './squareHotTopicsCollector'

/**
 * 2026-12-07 事故回归：01:15 那轮 captured，但十行讨论数全是 1623、币种全空。
 *
 * 与 12-06「全是 838」是同一个 bug 的第二次：就绪判定已经按「这一行」改了，取值脚本里的
 * 行作用域还是从**父节点**往上找——真实页面的链接本身就是一行（文本里含排名、话题、币种、
 * 涨跌、讨论数），父节点已经是整张列表，于是每一行都取到列表/第一行的读数。
 *
 * fixture 用真实中文页的十行形状（链接文本一整串，讨论数各不相同，只有第一行带币种与涨跌）。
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

const TEN_ROWS_HTML = `<div class="trends">${TOPICS.map((topic, index) => {
  const rank = index + 1
  const coin = index === 0 ? '<span>BTC</span><span>+0.37%</span>' : ''
  return `<a href="/zh-CN/square/hashtag/${encodeURIComponent(topic)}">${rank}<span>#${topic}</span>${coin}<span>${COUNTS[index]} 人讨论中</span></a>`
}).join('')}</div>`

function extract(): unknown {
  document.body.innerHTML = TEN_ROWS_HTML
  return new Function(`return ${SQUARE_HOT_TOPICS_EXTRACT_SCRIPT}`)()
}

describe('取值脚本的行作用域（2026-12-07 第二次同类事故）', () => {
  it('十行各取自己的讨论数，互不相同；不借第一行', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract() })
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.rows).toHaveLength(10)
    expect(read.rows.map((row) => row.discussingCount)).toEqual(COUNTS)
    expect(new Set(read.rows.map((row) => row.discussingCount)).size).toBe(10)
  })

  it('只有第一行带币种与涨跌，其余行缺席（不是第一行的值）', () => {
    const read = classifySquareTrends({ title: '', bodyText: '', rows: extract() })
    if (read.state !== 'ok') throw new Error('expected rows')
    expect(read.rows[0]).toMatchObject({ coinSymbol: 'BTC', coinChange: '+0.37%' })
    for (const row of read.rows.slice(1)) {
      expect(row.coinSymbol).toBeUndefined()
      expect(row.coinChange).toBeUndefined()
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
