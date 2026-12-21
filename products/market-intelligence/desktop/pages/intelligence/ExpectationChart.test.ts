import { describe, expect, it } from 'vitest'

import { readFileSync } from 'node:fs'

import { EXPECTATION_PLOT_INSET } from '@capabilities/macro-research/ui'

/**
 * 图在卡片里两头留白（用户 2026-11：「图表在卡片里面两边有好多空」）。
 *
 * 判据是**绘图区占卡宽的比例**：左 52 在容器与图里各给了一遍，右边 12 也给了两遍。
 * 这里按卡片自己的内距 + 图的内距算，改回重复内距就要红。
 */
describe('the plot fills the card', () => {
  const cardPadding = (): Readonly<{ left: number; right: number }> => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css', 'utf8')
    // 别处还有一条 `.mi-crypto-dashboard__macro-row > .mk-dash-expectation`，取带 padding 的那条。
    const rule = [...css.matchAll(/\.mk-dash-expectation \{([^}]*)\}/gu)]
      .map((match) => match[1] ?? '').find((body) => body.includes('padding:')) ?? ''
    const padding = /padding:\s*([^;]+);/u.exec(rule)?.[1]?.trim().split(/\s+/u) ?? []
    const [top, right = top, bottom = top, left = right] = padding
    // 四个值：上 右 下 左。
    return { left: Number.parseFloat(left!), right: Number.parseFloat(right ?? bottom ?? top!) }
  }

  it('spends the card padding and the plot inset once each, never twice', () => {
    const padding = cardPadding()
    expect(padding.right + EXPECTATION_PLOT_INSET.right, '右侧只剩 12px 内距').toBe(12)
    for (const cardWidth of [560, 740, 940]) {
      const plot = cardWidth - padding.left - padding.right - EXPECTATION_PLOT_INSET.left - EXPECTATION_PLOT_INSET.right
      // 旧形状：左边 52 在容器与图里各一遍、右边 12 也各一遍。改回来就会掉到它以下。
      const doubled = cardWidth - 52 - 12 - EXPECTATION_PLOT_INSET.left - EXPECTATION_PLOT_INSET.right
      expect(plot / cardWidth, `${cardWidth} 宽时绘图区占比必须比重复内距时高`).toBeGreaterThan(doubled / cardWidth)
      expect(plot, `${cardWidth} 宽时绘图区不许被挤到一半以下`).toBeGreaterThan(cardWidth / 2)
    }
  })
})

/**
 * 这一排的高度**只由钟表卡决定**（用户 2026-11：「怎么还是那么大」）。
 *
 * 两个坑：图那一格自带 `height = 330` 的默认值；绘图区的 `flex-basis: auto` 会拿上一次测到的
 * SVG 高度当内容占位，反过来把整排撑回旧高度。判据是三条：格子高度传入钟表卡的高度常量、
 * 绘图区 basis 归 0、整排没有自己的高度。
 */
describe('the macro row takes its height from the clock', () => {
  const read = (relative: string): string =>
    readFileSync(`products/market-intelligence/desktop/pages/intelligence/${relative}`, 'utf8')

  it('gives the chart cell the clock height and no height of its own', () => {
    const row = read('DashboardMacroRow.tsx')
    expect(row, '高度只有一个来源：钟表卡的几何常量').toContain('height={clockCardGeometry.cardHeight}')
    const css = read('cryptoDashboard.css')
    expect(css, '整排不许自己定高').toMatch(/\.mi-crypto-dashboard__macro-row \{[^}]*\}/u)
    expect(/\.mi-crypto-dashboard__macro-row \{[^}]*height:/u.test(css)).toBe(false)
    expect(css, '绘图区 basis 归 0，别拿上次测到的高度回灌').toMatch(/\.mk-dash-expectation__plot \{[^}]*flex: 1 1 0;/u)
  })
})
