import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 卡名与「子鼠 · 行情观察台」逐项相等（用户 2026-12-09：我们的卡名看着小一号、也细）。
 *
 * 基准来自子鼠那张卡自己的样式表（`CrossAssetObservationPanel.css` 的
 * `.mi-cross-asset [data-card-title-with-zodiac]`）——不是肉眼估的：
 *
 *   font-size: var(--font-card-title)     → 13
 *   line-height: var(--line-card-title)   → 1.4
 *   font-weight: 650
 *
 * 这三项必须与本卡逐字相同；谁改了一边而没改另一边，这条就红。
 */
const read = (relative: string): string => readFileSync(resolve(process.cwd(), relative), 'utf8')

function block(source: string, selector: string): string {
  const start = source.indexOf(selector)
  if (start < 0) return ''
  return source.slice(start, source.indexOf('}', start))
}

describe('卡名与子鼠卡同档', () => {

  /**
   * 卡头区域的内边距与「子鼠 · 行情观察台」同源（2026-12-09）：两卡都是
   * 「卡壳给 12、卡头自身 0、卡头到正文靠卡体 gap 8」这一套，不各写一份 padding。
   */
  it('卡头内边距与卡头→正文间距与子鼠卡同一套（卡壳 12 / 卡头 0 / gap 8）', () => {
    const cross = read('products/market-intelligence/desktop/features/industry/cross-asset/CrossAssetObservationPanel.css')
    const ours = read('products/market-intelligence/desktop/features/industry/cockpit/cockpitCard.css')
    // 卡壳：两边都是 12 的卡内距 + 8 的卡体间距。
    expect(block(cross, '.mi-cross-asset {')).toContain('padding: 12px')
    expect(block(cross, '.mi-cross-asset {')).toContain('gap: 8px')
    expect(block(ours, '.mi-cockpit-card {')).toContain('padding: 12px')
    expect(block(ours, '.mi-cockpit-card {')).toContain('gap: 8px')
    // 卡头行自己不加内边距（否则就是「边距套边距」）。
    const head = block(ours, '.mi-cockpit-card__head {')
    expect(head).not.toContain('padding:')
    expect(head).toContain('height: 22px')
  })

  it('font-size / line-height / font-weight 三项与子鼠卡逐字相等', () => {
    const baseline = block(
      read('products/market-intelligence/desktop/features/industry/cross-asset/CrossAssetObservationPanel.css'),
      '.mi-cross-asset [data-card-title-with-zodiac]'
    )
    const ours = block(
      read('products/market-intelligence/desktop/features/industry/cockpit/cockpitCard.css'),
      '.mi-cockpit-card__head h2'
    )
    expect(baseline, '子鼠卡的卡名规则没找到').not.toBe('')
    expect(ours, '本卡卡名规则没找到').not.toBe('')
    for (const declaration of [
      'font-size: var(--font-card-title)',
      'line-height: var(--line-card-title)',
      'font-weight: 650'
    ]) {
      expect(baseline).toContain(declaration)
      expect(ours, `本卡卡名缺 ${declaration}`).toContain(declaration)
    }
    // 卡名那一行不许带自定义字距（子鼠那边是默认 normal）：字距只允许出现在 `.mi-cockpit-card__name` 上设为 0。
    expect(block(read('products/market-intelligence/desktop/features/industry/cockpit/cockpitCard.css'), '.mi-cockpit-card__name'))
      .toContain('letter-spacing: 0')
  })
})
