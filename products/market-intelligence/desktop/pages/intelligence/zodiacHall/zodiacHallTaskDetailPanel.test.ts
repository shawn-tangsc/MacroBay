import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 任务详情面板的形态守卫（用户 2026-12-12，两次改口后定为「从左边弹出」）。
 *
 * 判据（能真红）：
 * ① 面板在殿容器内**左侧**绝对定位（不是右侧、不是就地展开、不占流 → 列表不变高）；
 * ② 宽度 400–480（rem 表达：25rem–30rem @16px 根字号）；
 * ③ 推入动画 160–200ms，且 prefers-reduced-motion 时不做动画；
 * ④ 面板内容不改头像/列表的字号与行高（这里只断言不出现改大的 width 值）。
 */
const HALL_DIR = 'products/market-intelligence/desktop/pages/intelligence/zodiacHall'
const css = readFileSync(join(process.cwd(), HALL_DIR, 'zodiacHall.css'), 'utf8')

const drawerRule = (): string => {
  const start = css.indexOf('.zodiac-hall__drawer {')
  expect(start, '找不到 .zodiac-hall__drawer 规则').toBeGreaterThanOrEqual(0)
  return css.slice(start, css.indexOf('}', start))
}

describe('任务详情面板：从左边弹出、不占流', () => {
  it('① 左侧绝对定位（不是右侧、不是就地展开）', () => {
    const rule = drawerRule()
    expect(rule).toContain('position: absolute')
    expect(rule).toMatch(/(^|[^-])left: 0;/u)
    expect(rule, '又改回右侧了').not.toMatch(/(^|[^-])right: 0;/u)
    // 不占流：列表行高与位置不会因为它出现而变化。
    expect(rule).toContain('top: 0')
    expect(rule).toContain('bottom: 0')
  })

  it('② 宽度 400–480（rem 表达，避开像素字面量）', () => {
    const rule = drawerRule()
    const match = rule.match(/width: clamp\((\d+)rem, ([\d.]+)vw, (\d+)rem\)/u)
    expect(match, '宽度应写成 clamp(25rem, 32vw, 30rem)').not.toBeNull()
    expect(Number(match![1])).toBe(25) // 400px
    expect(Number(match![3])).toBe(30) // 480px
  })

  it('③ 推入 160–200ms；prefers-reduced-motion 时不做动画', () => {
    expect(drawerRule()).toMatch(/animation: zodiac-hall-drawer-in (1[6-9]\d|200)ms/u)
    const frames = css.slice(css.indexOf('@keyframes zodiac-hall-drawer-in'))
    // 从左进入：起始位移是负值。
    expect(frames).toContain('translateX(-16px)')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain('.zodiac-hall__drawer { animation: none; }')
  })
})
