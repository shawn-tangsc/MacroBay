import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 利率路径抽屉的尺寸与字号守门（界面设计 2026-11-25 定）。
 *
 * 这里**只钉声明值**，不声称界面已验证：jsdom 没有布局，真几何（420/380 宽、滚 243/453、
 * 横向 0）靠界面设计那条无头探针，别拿这套用例当「界面已验」的证据。
 *
 * 钉的是三件日后最容易改坏、改坏了又只有人眼能发现的事：
 * 1. 尺寸只落在 `--overlay` 变体上——改基础规则会连分析详情一起变，而分析详情本轮不动；
 * 2. 那四个数（420 上限 / 380 下限 / 44% / 760 封顶）就是设计的结论，改它等于改设计；
 * 3. 正文里没有低于 meta 档（11px）的字号——9.5 / 10 / 10.5 那一批正是这次收掉的档外值。
 */
const directory = join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence')
const drawerCss = readFileSync(join(process.cwd(), 'capabilities/macro-research/ui/policy-path/policyPathDrawer.css'), 'utf8')
const workspaceCss = readFileSync(join(directory, 'marketAnalysisWorkspace.css'), 'utf8')

function ruleBody(css: string, selector: string): string[] {
  return [...css.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*\\{([^}]*)\\}`, 'gu'))]
    .map((match) => match[1] ?? '')
}

describe('policy drawer shell sizing', () => {
  it('shrinks only the overlay variant, leaving the inline analysis drawer at its own width', () => {
    const [overlay = ''] = ruleBody(workspaceCss, '.mi-analysis-drawer--overlay')
    expect(overlay).toContain('width: clamp(380px, 44%, 420px)')
    expect(overlay).toContain('top: 42px')
    expect(overlay).toContain('bottom: 0')
    expect(overlay).toContain('max-height: 760px')
    expect(overlay).toContain('border-radius: 0 12px 12px 0')
    expect(overlay).toContain('overflow: hidden')
    // 基础规则仍是「按变量取宽」，没有被这两档尺寸污染：分析详情还在用它。
    const [base = ''] = ruleBody(workspaceCss, '.mi-analysis-drawer')
    expect(base).toContain('width: min(var(--mi-drawer-width), 100%)')
    expect(base).not.toContain('clamp(380px, 44%, 420px)')
    expect(base).not.toContain('top: 42px')
  })

  it('keeps one scrolling surface and stops the scroll from dragging the layer behind it', () => {
    const [overlayBody = ''] = ruleBody(workspaceCss, '.mi-analysis-drawer--overlay .mi-analysis-drawer__body')
    expect(overlayBody).toContain('overscroll-behavior: contain')
    // 二级滚动条出现过一次就会把抽屉变成两条滚动：网格仍然是三行（头 / 正文 / 脚）。
    const [base = ''] = ruleBody(workspaceCss, '.mi-analysis-drawer')
    expect(base).toContain('grid-template-rows: auto minmax(0, 1fr) auto')
    expect(drawerCss).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/u)
  })
})

describe('policy drawer type scale', () => {
  it('has no font size below the meta tier, and none of the old off-scale values', () => {
    const declarations = [...drawerCss.matchAll(/font-size:\s*([^;]+);/gu)].map((match) => (match[1] ?? '').trim())
    expect(declarations.length).toBeGreaterThan(10)
    for (const value of declarations) {
      if (value.startsWith('var(')) continue
      const pixels = /^(\d+(?:\.\d+)?)px$/u.exec(value)
      // 字面量可以是任何尺寸，但不许掉到 11px 以下：小于 meta 档的字读者读不动。
      expect(pixels, `不是 token 也不是 px：${value}`).not.toBeNull()
      expect(Number(pixels![1]), `${value} 低于 --font-meta（11px）`).toBeGreaterThanOrEqual(11)
    }
    // 那一批档外值一个都不许回来（它们正是这次被收掉的）。
    for (const gone of ['9.5px', '10px', '10.5px']) expect(drawerCss).not.toContain(`font-size: ${gone}`)
  })

  it('marks the SEP badge as neutral, never as an interactive or status colour', () => {
    const [chip = ''] = ruleBody(drawerCss, '.mi-policy-drawer__chip')
    expect(chip).toContain('color: var(--text-secondary)')
    expect(chip).toContain('border: 1px solid var(--border-strong)')
    expect(chip).toContain('font-size: var(--font-meta)')
    // 静止标记跟着交互色走会被当成控件（红线第 5 条「假控件」）。
    expect(chip).not.toContain('var(--accent)')
    expect(chip).not.toContain('var(--caution)')
    expect(chip).not.toContain('background')
  })
})