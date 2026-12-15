import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { UST_TOOLTIP_WIDTH } from './ustCurveModel'

/**
 * 这张卡的样式必须**自成一体**，不能借用上面那张联动面板的作用域。
 *
 * 2026-11-22 界面设计复核时不签字：`<UstYieldCurveSection>` 是 `<CrossAssetObservationPanel>` 的
 * **兄弟**，而 `@container mi-cross-asset` 与 `--mi-cross-asset-*` 只在面板自己的 `.mi-cross-asset`
 * 上声明——所以这 21 处引用一条也没解析出来：两栏塌成一栏、表没有横竖线、表头不是灰的、
 * 图的网格与轴标签在深色下是黑的。这不是「颜色差一点」，是整块版式没有生效。
 *
 * 所以这张卡自己声明容器（量本卡宽度）与那一对栏宽；门户 token 直接引用 `--border` / `--muted` /
 * `--text` / `--surface`，**不再留任何一个跨组件的名字**。
 */
const css = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/ust-curve/ustYieldCurve.css'),
  'utf8'
)

/** 某个选择器那一段声明（从 `\n<selector> {` 到下一个 `\n}`）。 */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  expect(start, `${selector} 必须有一条自己的规则`).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf('\n}', start))
}

describe('国债收益率卡的样式边界', () => {
  it('declares its own container and its own pair of column widths', () => {
    const root = block('.mi-ust')
    expect(root).toContain('container-name: mi-ust;')
    expect(root).toContain('container-type: inline-size;')
    expect(root).toContain('--mi-ust-quote-medium: 320px;')
    expect(root).toContain('--mi-ust-quote-wide: 380px;')
  })

  it('switches the two columns on its own width, not on the panel above it', () => {
    const thresholds = css.match(/@container mi-ust \(min-width: (\d+)px\)/g) ?? []
    expect(thresholds).toHaveLength(2)
    expect(thresholds[0]).toBe('@container mi-ust (min-width: 800px)')
    expect(thresholds[1]).toBe('@container mi-ust (min-width: 1200px)')
    expect(css).not.toContain('@container mi-cross-asset')

    const grid = [...css.matchAll(/\.mi-ust__body:not\(\[data-whole="true"\]\) \{ grid-template-columns: ([^;]+);/g)]
      .map((match) => match[1])
    expect(grid).toHaveLength(2)
    expect(grid[0]).toContain('var(--mi-ust-quote-medium)')
    expect(grid[1]).toContain('var(--mi-ust-quote-wide)')
  })

  it('names no token owned by another feature', () => {
    expect(css.match(/--mi-cross-asset-[a-z-]*/g) ?? []).toHaveLength(0)
    // 剩下的颜色与线条落回门户 token，一种用途一个名字。
    expect(block('.mi-ust__table thead th')).toContain('border-bottom: 1px solid var(--border);')
    expect(block('.mi-ust__axis')).toContain('fill: var(--muted);')
  })

  it('owns only its inner 12 and the 8 to the body: the space between cards belongs to the page', () => {
    /**
     * 2026-12-09 §5 定稿（864… → `894da1075`）：卡间距 12 由页面容器
     * （`.mi-crypto-dashboard__scroll > * + *`）给，**卡自己不写 margin**——从前这里写 `margin-top: 16px`，
     * 加上下家自带的上边距，同一条竖线上就叠了两层留白（用户说的「一层一层叠边距」）。
     * 卡内距 12、卡头→正文 8（由卡体 gap 给），也都在这条用例里钉住。
     */
    const root = block('.mi-ust')
    // 注释里会提到旧写法（`margin-top: 16px`）：断言只看声明，不看注释。
    const declarations = root.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(declarations).not.toMatch(/margin-top:/)
    expect(root).toContain('padding: 12px;')
    expect(root).toContain('gap: 8px;')
    // 线只归下面那张面板；本卡根块不许出现 border（写成 `border-block` 也不许）。
    expect(root).not.toMatch(/\bborder/)
  })

  it('keeps the tooltip width in one place: the CSS and the placement threshold agree', () => {
    // 翻不翻边要靠 JS 先知道牌宽（`ustTooltipLeft` 的 228 = 12 + 210 + 6）。两处手抄迟早漂：
    // 牌子改宽而阈值没跟上，就会翻晚、右侧被裁 6–30px（正是跨资产图那笔修掉的形状）。
    const tooltip = block('.mi-ust__tooltip')
    const width = tooltip.match(/(?:^|;)\s*width: (\d+)px/)
    expect(width, '.mi-ust__tooltip 必须写死一个宽度').not.toBeNull()
    expect(Number(width![1])).toBe(UST_TOOLTIP_WIDTH)
  })

  it('signals clickability with hover brightness only: no underline, no arrow, accent on the focus ring alone', () => {
    const line = (prefix: string) => css.split('\n').find((entry) => entry.startsWith(prefix))
    const base = line('.mi-ust__row-link {')
    const hover = line('.mi-ust__row-link:hover {')
    const focus = line('.mi-ust__row-link:focus-visible {')
    expect(base, '.mi-ust__row-link 必须有一条自己的规则').toBeTruthy()
    expect(hover, ':hover 必须有一条自己的规则').toBeTruthy()
    expect(focus, ':focus-visible 必须有一条自己的规则').toBeTruthy()

    // 浏览器 UA 样式表给 `a:any-link` 自带 `text-decoration: underline`，全仓没有元素级的 `a` 重置，
    // 所以基规则**必须显式写 none**：删掉它下划线就回来（探针 2026-11-27 实测 underline → none）。
    // 这条断言由「不许出现 text-decoration」翻过来——旧的文本棘轮把缺陷固定住了，谁想修谁红。
    expect(base, '浏览器默认 a 自带下划线，基规则必须显式关掉').toContain('text-decoration: none')
    // 另外两个状态不许再把线加回来。
    for (const [state, rule] of [[':hover', hover], [':focus-visible', focus]] as const) {
      expect(rule, state).not.toContain('text-decoration')
    }
    // 常驻正文色（表里绿色已经在说「涨」，名字染强调色会被读成方向）；色相只在 hover 变，且只到 --text-strong。
    expect(base).toContain('color: var(--text);')
    expect(base).toContain('white-space: nowrap;')
    expect(base).not.toContain('--accent')
    expect(hover).toContain('color: var(--text-strong);')
    expect(hover).not.toContain('--accent')
    // --accent 只允许出现在焦点环这一条：键盘用户只有这一个信号。
    expect(focus).toContain('outline: 2px solid var(--accent);')
    expect(focus).not.toContain('color:')
    // 不加任何常驻标记（用户 2026-11-27）：没有箭头就没有 arrow 规则，也不许有装饰性伪元素。
    expect(line('.mi-ust__row-link svg {'), '箭头已删，这条规则也不该在').toBeUndefined()
    expect(css).not.toContain('.mi-ust__row-link::after')
    expect(css).not.toContain('.mi-ust__row-link::before')
    // `<a href>` 天生 pointer；自己写一条 cursor 反而像自绘控件。
    expect(css).not.toMatch(/cursor\s*:/u)
  })

  it('keeps every length inside the spacing scale and leaves no dead selector', () => {
    // 2px 不在 4/6/8/10/12/16 档里；行高 1.5 已经把两行分开了，4px 是档内最小值。
    expect(css).toMatch(/\.mi-ust__tooltip span \{[^}]*padding-block: 4px;/)
    // 行内「截至 …」已删（用户 2026-11-24）：那条样式若还留着，就是只删了渲染没删样式。
    expect(css).not.toContain('.mi-ust__row-as-of')
    // 浮层是条件渲染的，永远不会带 `hidden`；加载态走平台 `LoadingState`，没有自己的类。
    expect(css).not.toContain('[hidden]')
    expect(css).not.toContain('.mi-ust__loading')
    // 图不再可聚焦（改当图），焦点环随之没有存在的理由。
    expect(css).not.toContain('.mi-ust__svg:focus-visible')
  })
})
