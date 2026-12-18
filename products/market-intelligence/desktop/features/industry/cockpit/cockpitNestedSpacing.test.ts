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
const css = (file: string): string => {
  // cockpitCard.css 已随卡面进能力包；cockpitDrawer.css 还在产品侧。
  const base = file === 'cockpitCard.css'
    ? 'capabilities/derivatives/ui/cockpit'
    : 'products/market-intelligence/desktop/features/industry/cockpit'
  return readFileSync(resolve(process.cwd(), base, file), 'utf8')
}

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
   * 卡与卡之间的分界**由页面容器画**（架构师 2026-12-09 核出：本卡原先自己画的那条短线
   * 既不通栏、也不在「卡边 + 12」那条竖线上，与容器那条叠成了两层）。
   * 所以这张卡现在只负责「不自己画、也不自己加间距」。
   */
  it('卡自己不画分界线、也不自己加卡间距（交给页面容器）', () => {
    const card = css('cockpitCard.css')
    expect(block(card, '.mi-cockpit-card-slot::before')).toContain('content: none')
    const slot = block(card, '.mi-cockpit-card-slot {')
    expect(slot).not.toContain('margin-top:')
    expect(slot).not.toContain('padding-top:')
  })

  it('keeps the card slot from adding a second top margin under the row above', () => {
    const card = css('cockpitCard.css')
    const slot = block(card, '.mi-cockpit-card-slot {')
    expect(slot, '.mi-cockpit-card-slot 必须存在').not.toBe('')
    // 卡间距与分界线都归页面容器：本卡不许再自己加一层。
    expect(slot).not.toContain('margin-top:')
    expect(slot).not.toContain('padding-top:')
  })
})
