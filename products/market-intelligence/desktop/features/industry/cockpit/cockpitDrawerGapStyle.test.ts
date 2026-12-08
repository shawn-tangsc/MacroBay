import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/cockpitDrawer.css'), 'utf8')

function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  expect(start, `${selector} 必须有一条自己的规则`).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf('\n}', start))
}

describe('抽屉里「未接」那一行的样式', () => {
  it('有自己的一条规则，且是段说明那一档（不再走 UA 默认外边距）', () => {
    const gap = block('.mi-cockpit-drawer__gap')
    expect(gap).toContain('margin: 0;')
    expect(gap).toContain('font-size: var(--font-section);')
    expect(gap).toContain('line-height: var(--line-section);')
    expect(gap).toContain('color: var(--muted);')
  })
})
