import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 同一段空隙不许被两层各加一次（用户 2026-12-09 两次指着 DevTools）。
 *
 * 两处都是同一个形状：**注释说没有、代码还在加**。
 * - 抽屉：`.mi-analysis-drawer__body` 给 16，`.mi-cockpit-drawer__body` 又来一次 16 —— 合计 32；
 *   而 `.mi-cockpit-drawer` 上那句注释早就写着「由抽屉壳提供，这里不再叠加」。
 * - 卡片槽：上一行自己带下距，`.mi-cockpit-card-slot` 再给 `margin-top: 16` —— 两段空白叠起来。
 *
 * 这两条是**文本断言**，不是行为红证（CSS 在 happy-dom 里不做真布局）。真机口径写在下面对应用例的
 * 注释里：598×186 那个抽屉里的左右边距应是 **16**（不是 24/32），卡面与上一行之间是一段空白。
 */
const css = (file: string): string =>
  readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit', file), 'utf8')

/** 取一条规则块（第一个 `{` 到匹配的 `}`）。 */
function block(source: string, selector: string): string {
  const start = source.indexOf(selector)
  if (start < 0) return ''
  return source.slice(start, source.indexOf('}', start))
}

describe('nested containers do not each add the same spacing', () => {
  it('zeroes the cockpit drawer body when the analysis drawer already supplies its 16', () => {
    const drawer = css('cockpitDrawer.css')
    // 内层被外层包住时清零（后代选择器：独立打开时它自己的 16 仍然保留）。
    const nested = block(drawer, '.mi-analysis-drawer__body .mi-cockpit-drawer__body')
    expect(nested, '这条嵌套清零规则必须存在——删掉它就回到两层各 16、正文被挤窄一圈').not.toBe('')
    expect(nested).toContain('padding: 0')
    // 独立打开那一档仍然是 16，不许为了消叠加把它一起改成 0。
    expect(block(drawer, '.mi-cockpit-drawer__body {')).toContain('padding: 16px')
  })

  /**
   * 两张卡之间必须有分界（用户 2026-12-09：未羊·资金面 与 戌狗·合约驾驶舱 贴在一起像一张卡）。
   * 用 1px 线，不用背景/阴影（背景色已被用户否掉）。
   */
  it('驾驶舱卡上方有一条 1px 分隔线，左右内缩 16、上下各 16', () => {
    const card = css('cockpitCard.css')
    const line = block(card, '.mi-cockpit-card-slot::before')
    expect(line, '分隔线不存在——两张卡会连成一张').not.toBe('')
    expect(line).toContain('height: 1px')
    expect(line).toContain('background: var(--mi-dashboard-line)')
    expect(line).toContain('left: 16px')
    expect(line).toContain('right: 16px')
    const slot = block(card, '.mi-cockpit-card-slot {')
    expect(slot, '线上方 16px').toContain('margin-top: 16px')
    expect(slot, '线下方 16px').toContain('padding-top: 16px')
    // 区分卡片只许用线，不许用底色或阴影。
    expect(block(card, '.mi-cockpit-card {')).not.toContain('box-shadow')
  })

  it('keeps the card slot from adding a second top margin under the row above', () => {
    const card = css('cockpitCard.css')
    const slot = block(card, '.mi-cockpit-card-slot')
    // 2026-12-09 真机：上距 0 让上一张卡的 ETF 行与柱图压到本卡顶上，改回主档 8（不回到 16）。
    expect(slot, '.mi-cockpit-card-slot 必须存在').not.toBe('')
    // 上一行自己带下距：这里再来一个 16 就是两段空白叠在一起（用户指的就是这一处）。
    // 与上一张卡之间现在是「线上下各 16」：margin-top 16 + padding-top 16，不再是叠加的空隙。
    expect(slot).toContain('margin-top: 16px')
    expect(slot).toContain('padding-top: 16px')
  })
})
