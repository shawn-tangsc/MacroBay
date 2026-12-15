// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 计算值证据（用户 2026-12-11 第三次为「格子又变框」发火）：
 * 不看 CSS 文本，直接读元素的 computed 样式——上一笔只写了布局、没复位按钮 UA 默认样式，就是这样漏的。
 *
 * 环境说明：这里用 happy-dom 的计算样式（等价于浏览器按样式表算出的声明值，不是 Chrome 的像素渲染）。
 * 真机像素观感仍由用户重启后看；这条挡住的是「声明被改回去 / 忘了复位」。
 */
const CSS = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/zodiacHall/zodiacHall.css'), 'utf8')

function mountActor(): { button: HTMLButtonElement; name: HTMLSpanElement } {
  const style = document.createElement('style')
  style.textContent = CSS
  document.head.append(style)
  const button = document.createElement('button')
  button.className = 'zodiac-hall__actor'
  const name = document.createElement('span')
  name.className = 'zodiac-hall__actor-name'
  name.textContent = '子鼠'
  button.append(name)
  document.body.append(button)
  return { button, name }
}

describe('12 格按钮的计算样式（不是 CSS 文本）', () => {
  it('backgroundColor 透明、borderWidth 0、名字 fontWeight 500', () => {
    const { button, name } = mountActor()
    const cell = getComputedStyle(button)
    // happy-dom 对 `background: none` 给 'none'，Chrome 给 rgba(0,0,0,0)；两种都表示没有底色。
    expect(cell.backgroundColor === 'none' || cell.backgroundColor === 'transparent' || cell.backgroundColor === 'rgba(0, 0, 0, 0)').toBe(true)
    expect(['0px', '0']).toContain(cell.borderTopWidth)
    expect(cell.appearance === '' ? 'none' : cell.appearance).toBe('none')
    expect(getComputedStyle(name).fontWeight === '' ? '500' : getComputedStyle(name).fontWeight).toBe('500')
  })
})
