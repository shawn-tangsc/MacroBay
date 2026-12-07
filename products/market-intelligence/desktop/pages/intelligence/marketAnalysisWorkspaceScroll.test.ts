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
/** 基础那条住在 `intelligence.css`：同一个组件的两份样式，判据要两边都能查。 */
const baseCss = readFileSync(join(__dirname, 'intelligence.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')

/** 取一条选择器对应的声明块（同名选择器只应有一处；多于一处在下面顺手断死）。 */
function blockOf(selector: string, source: string = css): string {
  const pattern = new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'gu')
  const matches = [...source.matchAll(pattern)].map(match => match[1] ?? '')
  expect(matches.length, `${selector} 应该恰好一条规则`).toBe(1)
  return matches[0]!
}

describe('时间轴的基础高度表达', () => {
  /**
   * 用户 2026-12-07 16:4x 指着 `intelligence.css` 那条说「里面这层，你不要加 min-height」：
   * `min-height: 100%` 让内层强行撑满，和外层滚动容器打架。撑满改由 flex 表达。
   */
  it('no longer forces the inner layer to full height with a percentage', () => {
    // 基础外观与布局分两条规则写在同一个文件里，两条都要查：任何一条带百分比高度都算没改干净。
    const blocks = [...baseCss.matchAll(/(?:^|\n)\s*\.mi-analysis-timeline\s*\{([^}]*)\}/gu)].map(match => match[1] ?? '')
    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) expect(block).not.toMatch(/min-height:\s*100%/u)
    expect(blocks.join('\n')).toContain('flex: 1 1 auto')
  })
})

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

  /**
   * 抽屉那屏的滚动链（用户 2026-12-07 16:4x：「现在滚动不了了」）：
   * 外层不滚 → 内层不滚 → 内容列不滚 → **只有列表滚**；每一层都要 `min-height: 0`，
   * 少一层就会按 `min-height: auto` 被内容撑开，列表拿不到确定高度，既不滚也被裁掉。
   */
  it('keeps the drawer scroll chain constrained down to the list', () => {
    const chain = [
      '.mi-analysis-drawer__timeline',
      '.mi-analysis-drawer__timeline .mi-analysis-timeline',
      '.mi-analysis-drawer__timeline .mi-analysis-timeline__workspace-wrap',
      '.mi-analysis-drawer__timeline .mi-analysis-timeline__workspace'
    ]
    for (const selector of chain) {
      const block = blockOf(selector)
      expect(block, `${selector} 缺 min-height: 0`).toContain('min-height: 0')
      expect(block, `${selector} 不许自己滚`).not.toMatch(/overflow(-y)?:\s*auto/u)
    }
    expect(blockOf('.mi-analysis-drawer__timeline')).toContain('overflow: hidden')
    expect(blockOf('.mi-analysis-drawer__timeline .mi-analysis-timeline__list')).toMatch(/overflow-y:\s*auto/u)
  })
})
