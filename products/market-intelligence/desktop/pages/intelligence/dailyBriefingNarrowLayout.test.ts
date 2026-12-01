import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 窄档不许丢内容（用户 2026-12-01 真机：拖窄后左栏整块不见了）。
 *
 * 这一条只能对**样式表本身**判：jsdom 不做布局，量不到真实高度。事故的形状是「只改列、不改行」——
 * 列塌成一列、行还是基础规则里那一行 `minmax(0, 1fr)`，于是三块挤一行，先按内容高的两块占满，
 * 剩下的左栏被压成 0 高，再被 `overflow: hidden` 裁掉，而页面根也滚不动。所以判据落在两件事上：
 * ① 窄档把行改成**按内容流**、行数与块数一致；② 页面根在该断点可滚动，不靠裁切收场。
 */
const css = readFileSync(join(__dirname, 'dailyBriefing.css'), 'utf8')

/** 取一个 `@media` 块的内容（按花括号配平，嵌套规则也算在里面）。 */
function mediaBlock(query: string): string {
  const start = css.indexOf(`@media ${query} {`)
  if (start < 0) throw new Error(`no media block for ${query}`)
  let depth = 0
  for (let index = start + `@media ${query} {`.length - 1; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, index + 1)
    }
  }
  throw new Error(`unbalanced media block for ${query}`)
}

/** 该块里某条规则的声明体（同选择器只取一条，够用：这几个选择器在窄档里只出现一次）。 */
function declaration(block: string, selector: string, property: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(block)
  if (!match) return undefined
  const found = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'm').exec(match[1]!)
  return found?.[1]?.trim()
}

/** 行轨数：`auto auto auto` → 3；`minmax(0, 1fr)` → 1。 */
function rowTracks(value: string | undefined): number {
  if (value === undefined) return 0
  return value.replace(/minmax\([^)]*\)/g, 'X').trim().split(/\s+(?![^()]*\))/).length
}

describe('日报页窄档（≤1084）不丢内容', () => {
  const narrow = mediaBlock('(max-width: 1084px)')

  it('行按内容流排、行数与块数一致（左栏 + 正文 + 右栏 = 3）', () => {
    const rows = declaration(narrow, '.mi-daily-briefing-page__body', 'grid-template-rows')
    expect(rows).toBe('auto auto auto')
    expect(rowTracks(rows)).toBe(3)
  })

  it('列塌成一列后不再许诺「一行」，否则又被 1fr 挤成 0 高', () => {
    expect(declaration(narrow, '.mi-daily-briefing-page__body', 'grid-template-columns')).toBe('1fr')
    // 这条是本次事故的形状：一列 + 单行 1fr。反证：把 rows 改回 minmax(0,1fr)，上面那条立刻红。
    expect(declaration(narrow, '.mi-daily-briefing-page__body', 'grid-template-rows')).not.toBe('minmax(0, 1fr)')
  })

  it('滚动挪到内层——页面根不自滚，否则绝对定位的左抽屉会跟着内容滚', () => {
    // 2026-12-01 加了左抽屉之后：页面根保持 hidden，滚动交给 `.body`（抽屉相对页面固定）。
    expect(declaration(narrow, '.mi-daily-briefing-page', 'overflow')).toBe('hidden')
    expect(declaration(narrow, '.mi-daily-briefing-page__body', 'overflow-y')).toBe('auto')
    // 宽档同样是 hidden：那是「卡片自己滚」的既有设计。
    const wide = /(?:^|\n)\.mi-daily-briefing-page \{[^}]*\}/m.exec(css)?.[0] ?? ''
    expect(wide).toContain('overflow: hidden')
  })

  it('窄档下抽屉必须是绝对定位（回退到在流内 = 上下堆叠回潮）', () => {
    // 宽档关着时抽屉在流内当左栏；窄档若也在流内，就又回到「三块上下堆叠」那次事故的形状。
    expect(declaration(narrow, '.mi-daily-briefing__rail-drawer', 'position')).toBe('absolute')
  })

  it('三块都不被 max-height 以外的规则裁剪：堆叠后每块按自己的内容走', () => {
    expect(declaration(narrow, '.mi-daily-briefing-page__body > *', 'min-height')).toBe('0')
  })
})
