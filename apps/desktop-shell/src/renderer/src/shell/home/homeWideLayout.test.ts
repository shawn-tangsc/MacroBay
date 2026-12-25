/**
 * 宽屏两栏（设计稿 2026-12-17 版）的样式守卫。
 *
 * CSS 没法在单测里「跑一遍」看效果，所以这里钉的是**设计生效值的原样转写**：断点、列宽、行结构、
 * 右栏三块的比例、卡片/任务/监听帧的尺寸。改这些值等于改设计，会在这里先红。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const CSS = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')

/** 取一个媒体查询块（从 `@media ...` 到配对的右花括号）。 */
function mediaBlock(header: string): string {
  const start = CSS.indexOf(header)
  if (start < 0) return ''
  let depth = 0
  let index = start
  for (; index < CSS.length; index += 1) {
    const char = CSS[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return CSS.slice(start, index + 1)
    }
  }
  return CSS.slice(start)
}

const WIDE = mediaBlock('@media (min-width: 1400px) and (orientation: landscape)')

const declared = (selector: string, property: string): string | null => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  // 选择器必须从行首开始：否则 `.mbh-cards` 会命中 `.mbh-panel-left > .mbh-cards` 那条。
  const rule = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'u').exec(WIDE)
  if (rule === null) return null
  const line = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'u').exec(rule[1] ?? '')
  return line?.[1]?.trim() ?? null
}

describe('宽屏两栏样式', () => {
  it('断点是设计值 min-width:1400px 且限横屏', () => {
    expect(WIDE).not.toBe('')
    expect(WIDE.startsWith('@media (min-width: 1400px) and (orientation: landscape)')).toBe(true)
  })

  it('两栏结构：行 44px + 1fr；列 1.35fr / minmax(420px,.78fr)；header 跨两列', () => {
    expect(declared('.mbh-app', 'grid-template-rows')).toBe('44px minmax(0, 1fr)')
    expect(declared('.mbh-app', 'grid-template-columns')).toBe('minmax(0, 1.35fr) minmax(420px, 0.78fr)')
    expect(declared('.mbh-header', 'grid-column')).toBe('1 / -1')
    expect(declared('.mbh-stage', 'grid-column')).toBe('1')
    expect(declared('.mbh-footer', 'grid-column')).toBe('2')
    expect(declared('.mbh-footer', 'border-top')).toBe('none')
    expect(declared('.mbh-footer', 'border-left')).toBe('1px solid rgba(140, 120, 255, 0.15)')
  })

  it('左栏四行：卡片/值班/任务区，任务区 minmax(132px,1fr) 可滚', () => {
    expect(declared('.mbh-panel-left', 'grid-template-rows')).toBe(
      'auto minmax(0, auto) auto minmax(132px, 1fr)'
    )
    expect(declared('.mbh-panel-left > .mbh-tasks', 'min-height')).toBe('132px')
    expect(declared('.mbh-panel-left > .mbh-tasks', 'overflow')).toBe('auto')
  })

  it('右栏监听帧：26% 高、150–32%；两列网格、列距 14', () => {
    expect(declared('.mbh-panel-right', 'flex')).toBe('0 0 26%')
    expect(declared('.mbh-panel-right', 'min-height')).toBe('150px')
    expect(declared('.mbh-panel-right', 'max-height')).toBe('32%')
    expect(declared('.mbh-term', 'grid-template-columns')).toBe('minmax(0, 1fr) minmax(0, 1fr)')
    expect(declared('.mbh-term', 'column-gap')).toBe('14px')
  })

  it('卡片 6 列、任务 2 列且固定 86px（与竖档同一套）', () => {
    expect(declared('.mbh-cards', 'grid-template-columns')).toBe('repeat(6, minmax(0, 1fr))')
    expect(declared('.mbh-day-grid', 'grid-template-columns')).toBe('1fr 1fr')
    expect(declared('.mbh-day-grid .mbh-task', 'height')).toBe('86px')
    expect(declared('.mbh-card', 'padding')).toBe('5px 6px')
  })
})

describe('角色卡选中态样式（中性抬升，角色色只留左侧竖条）', () => {
  /** 取文件根级某条选择器的声明块（不限定媒体查询）。 */
  const rootDeclared = (selector: string, property: string): string | null => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const rule = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'u').exec(CSS)
    if (rule === null) return null
    const line = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'u').exec(rule[1] ?? '')
    return line?.[1]?.trim() ?? null
  }
  const selectedRule = (): string => {
    const rule = /(?:^|\n)\s*\.mbh-card\.is-selected\s*\{([^}]*)\}/u.exec(CSS)
    return rule?.[1] ?? ''
  }

  it('选中的卡是中性浅高亮：不再把角色 accent 刷到边框/底色/外圈', () => {
    const block = selectedRule()
    expect(block).not.toBe('')
    expect(block).not.toContain('--accent')
    expect(block).not.toContain('color-mix')
    expect(rootDeclared('.mbh-card.is-selected', 'background')).toBe('rgba(255, 255, 255, 0.10)')
    expect(rootDeclared('.mbh-card.is-selected', 'border-color')).toBe('rgba(255, 255, 255, 0.30)')
    expect(rootDeclared('.mbh-card.is-selected', 'box-shadow')).toBe('none')
  })

  it('未选中卡、左侧 accent 条与键盘焦点环保持不变', () => {
    expect(rootDeclared('.mbh-card', 'background')).toBe('rgba(255, 255, 255, 0.04)')
    expect(rootDeclared('.mbh-card', 'border')).toBe('1px solid rgba(255, 255, 255, 0.07)')
    expect(rootDeclared('.mbh-card:before', 'background')).toBe('var(--accent, var(--vio))')
    expect(rootDeclared('.mbh-card--button:focus-visible', 'outline')).toBe('2px solid var(--accent, var(--vio))')
    expect(rootDeclared('.mbh-card--button:focus-visible', 'outline-offset')).toBe('2px')
  })
})

describe('任务日期分组标题吸顶（sticky section header）', () => {
  const rootRule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const rule = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'u').exec(CSS)
    return rule?.[1] ?? ''
  }
  const rootDeclared = (selector: string, property: string): string | null => {
    const line = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'u').exec(rootRule(selector))
    return line?.[1]?.trim() ?? null
  }

  it('日期标题在 .mbh-tasks 滚动容器内 sticky 到顶部，有不透明底色并盖过卡片', () => {
    expect(rootDeclared('.mbh-tasks', 'overflow')).toBe('auto')
    expect(rootDeclared('.mbh-day-title', 'position')).toBe('sticky')
    expect(rootDeclared('.mbh-day-title', 'top')).toBe('0')
    expect(rootDeclared('.mbh-day-title', 'z-index')).toBe('3')
    expect(rootDeclared('.mbh-day-title', 'background')).toBe('var(--mbh-panel-solid)')
    expect(rootDeclared('.mbh-root', '--mbh-panel-solid')).toBe('#0a0816')
    // 任务卡留出吸顶标题高度，键盘聚焦滚入时焦点环不被标题盖住。
    expect(rootDeclared('.mbh-task', 'scroll-margin-block-start')).toBe('var(--mbh-day-title-sticky-offset)')
    const offset = rootDeclared('.mbh-root', '--mbh-day-title-sticky-offset')
    // 实际标题：mono 12px normal 行盒约 17px + padding 4px + border 1px = 22px；offset 必须 ≥ 该高度。
    const formula = /^calc\(var\(--mbh-fs-12\) \* ([\d.]+) \+ 4px \+ 1px\)$/u.exec(offset ?? '')
    expect(formula, `unexpected offset formula: ${String(offset)}`).not.toBeNull()
    expect(Number(formula![1]) * 12 + 4 + 1).toBeGreaterThanOrEqual(22)
    // 不改标题视觉：标题自身没有显式 line-height。
    expect(rootDeclared('.mbh-day-title', 'line-height')).toBeNull()
    // 标题与滚动容器之间没有 overflow:hidden 的祖先破坏 sticky。
    expect(rootDeclared('.mbh-day-group', 'overflow')).toBeNull()
    expect(rootDeclared('.mbh-day-title', 'overflow')).toBeNull()
  })

  it('日期标题 DSH 段单行：标签可省略、数值永不截断、不可用值用 muted', () => {
    expect(rootDeclared('.mbh-day-title', 'flex-wrap')).toBe('nowrap')
    // 日期本身也不许收缩换行（2026-12-26 的连字符是换行点）。
    expect(rootDeclared('.mbh-day-title > span:first-child', 'flex')).toBe('0 0 auto')
    expect(rootDeclared('.mbh-day-title > span:first-child', 'white-space')).toBe('nowrap')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh', 'display')).toBe('flex')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh-label', 'text-overflow')).toBe('ellipsis')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh-label', 'overflow')).toBe('hidden')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh-value', 'white-space')).toBe('nowrap')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh-value', 'flex')).toBe('0 0 auto')
    expect(rootDeclared('.mbh-day-title .mbh-day-dsh-value.is-unavailable', 'color')).toBe('var(--muted)')
    expect(rootRule('.mbh-day-tokens')).toBe('')
  })

  it('任务区不再有独立的今日用量行；日期标题不再被旧的 task-head 行挤占', () => {
    expect(rootRule('.mbh-task-head')).toBe('')
    expect(rootRule('.mbh-task-title')).toBe('')
    expect(rootRule('.mbh-task-meta')).toBe('')
  })
})
