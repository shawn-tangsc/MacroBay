import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 滚动容器归谁（用户 2026-12-07 16:5x：他在 DevTools 里看到 `<section class="mi-analysis-timeline">`
 * 自己带 `scroll`——于是整块 section（连同表头与背景）跟着内容一起滚）。
 *
 * 三条判据，都按**规则块**比对，不按整份 CSS 里出现过就算：
 * ① agent 工作区那一屏的 section 不许再滚；
 * ② 它的内容列必须是滚动容器（`overflow-y: auto`），表头因此固定；
 * ③ 抽屉那一屏仍是 `overflow: visible`（外层 pane 才是滚动容器，一次滚轮不该跳两格）。
 */
const css = readFileSync(join(__dirname, 'marketAnalysisWorkspace.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')

/** 取一条选择器对应的声明块（同名选择器只应有一处；多于一处在下面顺手断死）。 */
function blockOf(selector: string): string {
  const pattern = new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'gu')
  const matches = [...css.matchAll(pattern)].map(match => match[1] ?? '')
  expect(matches.length, `${selector} 应该恰好一条规则`).toBe(1)
  return matches[0]!
}

describe('时间轴的滚动容器', () => {
  it('does not let the agent-workspace section scroll with its content', () => {
    const section = blockOf('.mi-analysis-agent-workspace .mi-analysis-timeline')
    expect(section).toContain('overflow: hidden')
    expect(section).not.toMatch(/overflow(-y)?:\s*auto/u)
  })

  it('scrolls the content column instead, so the header and the background stay put', () => {
    const workspace = blockOf('.mi-analysis-agent-workspace .mi-analysis-timeline__workspace')
    expect(workspace).toMatch(/overflow-y:\s*auto/u)
    expect(workspace).toContain('min-height: 0')
  })

  /**
   * 抽屉那屏是**两层** section（用户 2026-12-07 16:3x DevTools）：外层滚动同样会让表头跟着走。
   * 现在外两层都不滚，只有列表滚。
   */
  it('does not let the drawer pane scroll either: only its list scrolls', () => {
    const pane = blockOf('.mi-analysis-drawer__timeline')
    expect(pane).toContain('overflow: hidden')
    expect(pane).not.toMatch(/overflow(-y)?:\s*auto/u)
    expect(blockOf('.mi-analysis-drawer__timeline .mi-analysis-timeline__list')).toMatch(/overflow-y:\s*auto/u)
  })

  /** 重点舆情那块仍自己滚，不和时间轴共用一个滚动条（用户 2026-12-01 定）。 */
  it('keeps the sentiment block on its own scroll container', () => {
    expect(blockOf('.mi-agent-drawer__news')).toMatch(/overflow-y:\s*auto/u)
  })

  it('leaves the drawer screen alone: its outer pane still scrolls', () => {
    const drawer = blockOf('.mi-analysis-drawer__timeline .mi-analysis-timeline')
    expect(drawer).toContain('overflow: visible')
    expect(drawer).not.toMatch(/overflow(-y)?:\s*auto/u)
  })
})
