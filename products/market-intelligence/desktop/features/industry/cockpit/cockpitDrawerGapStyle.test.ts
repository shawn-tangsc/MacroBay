import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/cockpitDrawer.css'), 'utf8')

/**
 * 某个选择器所在的声明块（支持分组选择器：`a,\nb { … }` 里 `a` 也算有规则）。
 * 从整块的开头取到第一个 `}`，所以分组里的另一条选择器读到的也是同一组声明。
 */
function block(selector: string): string {
  // 选择器后面可能是 `,`（分组）也可能是 `{`（独占一条）。
  const at = css.search(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[,{]`))
  expect(at, `${selector} 必须有一条自己的规则`).toBeGreaterThan(-1)
  // 回到这一块开头（分组选择器可能在上一行），再取到 `}`。
  const open = css.indexOf('{', at)
  const start = css.lastIndexOf('\n', at) + 1
  return css.slice(start, css.indexOf('\n}', open))
}

describe('抽屉里「未接」那一行的样式', () => {
  it('段标题、段说明、读数、锚点、间距都回到规范档位', () => {
    const head = block('.mi-cockpit-drawer__section-head h3')
    expect(head).toContain('font-size: var(--font-card-title);')
    expect(head).toContain('line-height: var(--line-card-title);')
    expect(head).toContain('font-weight: 650;')

    const how = block('.mi-cockpit-drawer__section-head p')
    expect(how).toContain('font-size: var(--font-section);')
    expect(how).toContain('line-height: var(--line-section);')
    expect(how).not.toContain('font-weight')

    const value = block('.mi-cockpit-drawer__dial-value')
    expect(value).toContain('font-weight: 500;')
    expect(value).toContain('font-variant-numeric: tabular-nums;')

    // 间距进主档 4/6/8/10/12/16：2px 与 20px 都不在档里。
    expect(block('.mi-cockpit-drawer')).toContain('gap: 16px;')
    expect(block('.mi-cockpit-drawer__nav a')).toContain('padding: 4px 10px;')
    expect(block('.mi-cockpit-drawer__dial-caption')).toContain('gap: 4px;')
    // 刻度条：260 只作上限（固定 260 在 800 宽抽屉里每边越出 7.33px）。
    const strip = block('.mi-cockpit-drawer__dial-strip')
    expect(strip).toContain('width: 100%;')
    expect(strip).toContain('max-width: 260px;')

    // 焦点环只许强调色：警示色不许当焦点环。
    const focus = block('.mi-cockpit-drawer__nav a:focus-visible')
    expect(focus).toContain('outline: 2px solid var(--accent);')
    expect(focus).not.toContain('caution')
  })

  it('有自己的一条规则，且是段说明那一档（不再走 UA 默认外边距）', () => {
    const gap = block('.mi-cockpit-drawer__gap')
    expect(gap).toContain('margin: 0;')
    expect(gap).toContain('font-size: var(--font-section);')
    expect(gap).toContain('line-height: var(--line-section);')
    expect(gap).toContain('color: var(--muted);')
  })
})
