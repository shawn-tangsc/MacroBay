// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { isSquareHotTopicsRowReady, SQUARE_HOT_TOPICS_WAIT_SCRIPT } from './squareHotTopicsCollector'

/**
 * 2026-12-06 事故回归：等待条件永远不成立，30 分钟一轮连四轮 `wait-timeout`。
 *
 * 真浏览器抓到的行形状（Chief 给的原文）：链接文本以**排名数字**开头，`#` 不在开头——
 * `anchor.textContent = "1#量子威胁下比特币波动剧烈，底部何时出现？BTC+0.37%958 人讨论中"`。
 * 旧条件要求「链接文本以 `#` 开头」，于是真实页面永远判假；09:32 那次成功只是当时条件还没收紧。
 *
 * 两条判据都钉在这里：纯函数喂真实文本必须判真；页面脚本喂真实 DOM 也必须判真。
 * 谁把条件改回「以 # 开头」，这组用例就会红。
 */
const REAL_ROW_HTML = `
<div class="trends">
  <div class="trend-row">
    <a href="/zh-CN/square/hashtag/%E9%87%8F%E5%AD%90">1#量子威胁下比特币波动剧烈，底部何时出现？BTC+0.37%958 人讨论中</a>
  </div>
</div>`

const REAL_ROW_TEXT = '1#量子威胁下比特币波动剧烈，底部何时出现？BTC+0.37%958 人讨论中'

/** 在页面里跑等待脚本（与平台 `executeJavaScript` 同一条表达式）。 */
function pageReady(html: string): boolean {
  document.body.innerHTML = html
  return Boolean(new Function(`return ${SQUARE_HOT_TOPICS_WAIT_SCRIPT}`)())
}

describe('等待条件：真实 DOM 形状（排名数字在前）', () => {
  it('纯函数把真实文本 `1#…` 判真（不以 # 开头也算就绪）', () => {
    expect(isSquareHotTopicsRowReady({ href: '/zh-CN/square/hashtag/x', rowText: REAL_ROW_TEXT })).toBe(true)
  })

  it('纯函数认英文站的行（838 Discussing），也认 href 不带 hashtag 时判假', () => {
    expect(isSquareHotTopicsRowReady({ href: 'https://www.binance.com/en/square/hashtag/X', rowText: '1#X BTC -0.99% 838 Discussing' })).toBe(true)
    expect(isSquareHotTopicsRowReady({ href: 'https://www.binance.com/zh-CN/square', rowText: REAL_ROW_TEXT })).toBe(false)
  })

  it('页面脚本对真实 DOM 判真（旧条件「以 # 开头」在这份 DOM 上是假）', () => {
    expect(pageReady(REAL_ROW_HTML)).toBe(true)
  })

  it('页面脚本不拿整页文本当判据：只有导航链接、没有讨论数时判假', () => {
    expect(pageReady('<nav><a href="/zh-CN/square/hashtag/X">1#X</a></nav>')).toBe(false)
  })

  it('页面脚本要求「这一行自己」有讨论数：别的区块有数字、这一行没有也判假', () => {
    expect(pageReady(`
      <div class="trend-row"><a href="/zh-CN/square/hashtag/X">1#X</a></div>
      <aside>958 人讨论中</aside>
    `)).toBe(false)
  })
})
