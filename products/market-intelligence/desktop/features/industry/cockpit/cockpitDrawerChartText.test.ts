import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 抽屉里所有图的文字只许走四个档（用户 2026-12-09：「字也太小了」，Chief 定 12/12/12/13）：
 * 轴刻度数字、图例、图名 12px；图内数值标注 13px。一图一个字号就是这次被点名的毛病。
 *
 * 判据读的是**样式表里真正生效的那条声明**：同一类元素在多个选择器组里出现时，取最后一组
 * （CSS 同优先级后者生效），免得改了一处、另一处还是旧值却判绿。
 */
const CSS = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/cockpitDrawer.css'),
  'utf8'
)

/** 注释先删掉：注释里的 `*` 会粘在选择器上，让「这个选择器存在」判成不存在。 */
const RULES = CSS.replace(/\/\*[\s\S]*?\*\//g, '')

/**
 * 某个选择器**合并后**的声明（同优先级下逐条属性覆盖；同一选择器可以出现在多条规则里，
 * 比如「字号」在一条、「字体族」在另一条——只取最后那一整块会漏掉先写的那条）。
 */
function declarationsOf(selector: string): string {
  let merged = ''
  for (const match of RULES.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((item) => item.trim())
    if (selectors.includes(selector)) merged += match[2]!
  }
  return merged
}

/** 字号取**最后一条**声明（与浏览器一致），没写就是 0。 */
function fontSizeOf(selector: string): number {
  let value = 0
  for (const match of RULES.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((item) => item.trim())
    if (!selectors.includes(selector)) continue
    const size = match[2]!.match(/font-size:\s*([^;]+);/)
    if (size !== null) value = px(size[1]!.trim())
  }
  return value
}

const px = (value: string): number => Number(value.replace('px', ''))

describe('抽屉图表文字档：轴刻度 / 图例 / 图名 12px，图内数值 13px', () => {
  const axisLike = [
    '.mi-cockpit-drawer__chart-tick',
    '.mi-cockpit-drawer__chart-legend',
    '.mi-cockpit-drawer__chart-title'
  ]

  it('三个同档类都是 12px，且完全相等', () => {
    const sizes = axisLike.map((selector) => fontSizeOf(selector))
    for (const size of sizes) expect(size, `轴/图例/图名不是 12px：${sizes.join('/')}`).toBe(12)
    expect(new Set(sizes).size).toBe(1)
  })

  it('三张图原有的轴类都提到 12px，图内数值 13px，不许再回 --font-meta（11）', () => {
    for (const selector of ['.mi-cockpit-drawer__heat-axis', '.mi-cockpit-drawer__map-axis']) {
      const body = declarationsOf(selector)
      expect(fontSizeOf(selector), `${selector} 不是 12px`).toBe(12)
      expect(body, `${selector} 还在用 11px 档`).not.toContain('--font-meta')
    }
    for (const selector of ['.mi-cockpit-drawer__map-price-label', '.mi-cockpit-drawer__chart-value']) {
      expect(fontSizeOf(selector), `${selector} 不是 13px`).toBe(13)
    }
    // 统计行（图下那句）与图例也统一 12px。
    expect(declarationsOf('.mi-cockpit-drawer__extras-caption')).toContain('font-size: 12px;')
    expect(declarationsOf('.mi-cockpit-drawer__legend')).toContain('font-size: 12px;')
  })

  it('轴刻度用次要色：对深色底够 4.5:1（与双轴图实测 7.12:1 同一个 token）', () => {
    expect(declarationsOf('.mi-cockpit-drawer__chart-tick')).toContain('fill: var(--mi-dashboard-muted);')
  })
})
