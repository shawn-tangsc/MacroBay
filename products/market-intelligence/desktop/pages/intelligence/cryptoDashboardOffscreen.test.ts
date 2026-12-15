import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 屏外分块不许被「顺手简化」成写死高度（Chief 2026-12-10 定）。
 *
 * `content-visibility: auto` 让浏览器跳过屏外分块的布局与绘制；`contain-intrinsic-size: auto <N>`
 * 里的 **`auto` 关键字才是关键**：它让浏览器在第一次渲染后**记住真实高度**，`N` 只在首屏未渲染前
 * 用一次估值。所以：
 *
 * - 把 `auto` 删成纯数字 → 每一帧都按那个数占位，卡内容一变（换行、数字变宽）就与真实高度不符，
 *   滚动条跳得比现在更明显；
 * - 把 `N` 写成 0 → 屏外分块按 0 高占位，滚动到底部时滚动条长度整个错掉。
 *
 * 两个都得在。这条守卫读的是**文件**，不是运行结果——它拦的正是「有人为了好看把 auto 去掉」。
 */
const CSS = 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'

/** 这三个分块是整页竖向列表的主干（国债/子鼠、恐惧与防跌溢价、资金面与持仓）。 */
const OFFSCREEN_BLOCKS = [
  '.mi-crypto-dashboard__capital-positioning-row',
  '.mi-crypto-dashboard__defensive-premium-row',
  '.mi-crypto-dashboard__positioning-row'
] as const

function ruleOf(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) return ''
  return css.slice(start + selector.length + 2).split('}')[0]!
}

describe('屏外分块的 contain-intrinsic-size 保留 auto 语义', () => {
  const css = readFileSync(resolve(process.cwd(), CSS), 'utf8')

  it.each(OFFSCREEN_BLOCKS)('%s：既跳过屏外绘制，又记住真实高度', selector => {
    const rule = ruleOf(css, selector)
    expect(rule, `${selector} 找不到规则`).not.toBe('')
    expect(rule).toContain('content-visibility: auto')
    // `auto <正整数 px>`：`auto` 在、数也大于 0。
    const intrinsic = /contain-intrinsic-size:\s*auto\s+(\d+(?:\.\d+)?)px/u.exec(rule)
    expect(intrinsic, `${selector} 的 contain-intrinsic-size 必须写成 auto <N>px`).not.toBeNull()
    expect(Number(intrinsic![1]), `${selector} 的估值高度不能是 0`).toBeGreaterThan(0)
  })
})
