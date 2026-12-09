import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 卡名与「子鼠 · 市场状态」逐项相等（用户 2026-12-09：我们的卡名看着小一号、也细）。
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
