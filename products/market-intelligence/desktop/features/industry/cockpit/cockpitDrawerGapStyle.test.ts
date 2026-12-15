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
    // 边距不叠加：内层容器 padding 为 0，左右 16 由抽屉壳提供。
    expect(block('.mi-cockpit-drawer')).toContain('padding: 0;')
    expect(css).not.toContain('.mi-cockpit-drawer__nav')
    // 紧凑版（2026-12-09）：标签到读数 2px。
    expect(block('.mi-cockpit-drawer__dial-caption')).toContain('gap: 2px;')
    // 表下面不再挂横向刻度条：真机把它读成骨架期的占位框（2026-12-09）。
    expect(css).not.toContain('.mi-cockpit-drawer__dial-strip')

    // 图表与图例之间 6px（紧凑版）。
  })

  /**
   * 段头只有一行（用户 2026-12-09：ⓘ 独占一行会把标题顶下去，白多约 20px）。
   * happy-dom 量不到高度，钉住让「不会多出一行」的样式契约：横向排、垂直居中、间隙 6px。
   */
  it('段头单行：ⓘ 与标题同一行、垂直居中、不留额外行高', () => {
    const head = block('.mi-cockpit-drawer__section-head')
    expect(head, '段头还在纵向排，图标会独占一行').toContain('display: flex;')
    expect(head).not.toContain('flex-direction: column;')
    expect(head).toContain('align-items: center;')
    expect(head).toContain('gap: 6px;')
    // 高度锁在一行标题档上，多出来的只有 8px 上下内距。
    expect(head).toContain('min-height: calc(var(--line-card-title) + 8px);')
    // 标题自身不许带上下外边距（会把行高顶开）。
    expect(block('.mi-cockpit-drawer__section-head h3')).toContain('margin: 0;')
  })

  /**
   * 抽屉紧凑版（用户 2026-12-09）：左右 16、段与段 16、段头到图 8、页头 48 头像 + 上下 12。
   * happy-dom 量不到像素高度，钉住这几条数值契约；删掉锚点条那一行由 nav 用例单独守。
   */
  it('紧凑档：内边距/段间距/段头到图/页头高度都收到指定值', () => {
    const drawer = block('.mi-cockpit-drawer')
    // 左右内边距由抽屉壳的 `__body`（16px）提供，内层容器不再叠加。
    expect(drawer).toContain('padding: 0;')
    expect(drawer).toContain('gap: 16px;')
    expect(block('.mi-cockpit-drawer__section')).toContain('gap: 8px;')
    // 页头：头像 48、上下 12。
    expect(block('.mi-cockpit-drawer__avatar')).toContain('width: 40px;')
    expect(block('.mi-cockpit-drawer__avatar')).toContain('height: 40px;')
    expect(block('.mi-cockpit-drawer__header')).toContain('padding: 12px 0;')
    // 页头总高 ≤72px（头像 40 + 上下 12 + 两行文字）。
    expect(block('.mi-cockpit-drawer__header')).toContain('max-height: 72px;')
    // 三只表：仪表下沿到标签 8、标签到读数 2。
    expect(block('.mi-cockpit-drawer__dial')).toContain('gap: 8px;')
    expect(block('.mi-cockpit-drawer__dial-caption')).toContain('gap: 2px;')
  })

  /**
   * 抽屉里不许有 sticky/fixed（用户 2026-12-09：段标题吸顶带不透明底色，横跨一行把三只表盖住）。
   * 先剥掉注释再断言——注释里出现这个词不算。
   */
  it('抽屉内没有 sticky / fixed：标题随内容滚，不覆盖图表', () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(stripped).not.toContain('position: sticky')
    expect(stripped).not.toContain('position: fixed')
    expect(block('.mi-cockpit-drawer__section-head')).toContain('position: static;')
  })

  it('段容器不带自己的内边距与边框：边距只由抽屉壳给一层', () => {
    const section = block('.mi-cockpit-drawer__section')
    expect(section, '段容器又加了内边距').not.toContain('padding')
    expect(section, '段容器又加了边框').not.toContain('border')
    expect(section, '段容器又加了圆角').not.toContain('border-radius')
    expect(section).not.toContain('box-shadow')
  })

  it('有自己的一条规则，且是段说明那一档（不再走 UA 默认外边距）', () => {
    const gap = block('.mi-cockpit-drawer__gap')
    expect(gap).toContain('margin: 0;')
    expect(gap).toContain('font-size: var(--font-section);')
    expect(gap).toContain('line-height: var(--line-section);')
    expect(gap).toContain('color: var(--muted);')
  })
})
