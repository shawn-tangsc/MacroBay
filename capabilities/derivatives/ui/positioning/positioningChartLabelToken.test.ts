import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 跨层字号 token 守卫：产品页 `cryptoDashboard.css` 定义 `--mi-chart-label-size`，
 * 能力包 `PositioningPanel.css` 的字号全部引用它。跨层约定随 derivatives UI 收在能力包，
 * 产品页 CSS 路径按仓库根读取。
 */
const token = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'),
  'utf8'
)
const styles = readFileSync(
  resolve(process.cwd(), 'capabilities/derivatives/ui/positioning/PositioningPanel.css'),
  'utf8'
)

describe('positioning 卡的字号 token', () => {
  it('takes its size from the one chart-label token, the same one the axis uses', () => {
    // 牌与轴标签同一档：写死一个 9 就会各改各的，两处对不齐也没人发现。
    expect(token).toContain('--mi-chart-label-size: 9px')
    expect(styles).toMatch(/\.mi-positioning-panel__hint-chip text \{[^}]*font-size: var\(--mi-chart-label-size\)/)
    expect(styles).toMatch(/\.mi-positioning-panel__tick \{[^}]*font-size: var\(--mi-chart-label-size\)/)
    expect(styles).toMatch(/\.mi-positioning-panel__lane \{[^}]*font-size: var\(--mi-chart-label-size\)/)
    // 这张卡里不再有裸 9px 的字号。
    expect(styles).not.toMatch(/font-size:\s*9px/)
  })
})
