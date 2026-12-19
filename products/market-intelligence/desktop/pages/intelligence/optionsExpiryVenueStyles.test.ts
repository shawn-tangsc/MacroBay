import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 到期详情块底那行外链的样式（Chief 2026-11-26）。
 *
 * 起因是一个现成反例：`OptionsExpiryVenueLinks` 里的 `.mk-dayexpiry__venues` /
 * `.mk-dayexpiry__venues-label` / `.mk-dayexpiry__venue` 三个类名**全仓一条 CSS 都没有**，
 * 于是那行链接是浏览器默认的链接色加下划线，外层 `<p>` 还带着 UA 的上下外边距——和周边的
 * 「meta 档、次级色、4/8 间距」不是一个视觉体系。与 `calendarValueMarkerStyles.test.ts`
 * 记的是同一类病：类名没有规则，长什么样全靠运气。
 *
 * 定稿（与 `.mk-dayexpiry` 那一块同一套读法）：整行占满一块（`flex-basis: 100%`）、
 * 换行、间距 4/8 档、`<p>` 的 UA 外边距归零；标签是说明（`var(--muted)`），链接走强调色
 * token（`var(--accent)`）并带可见的 focus 环。
 *
 * **它是样式表文本棘轮**：`vitest` 不处理 CSS，量不到计算值；真机观感归界面设计与用户。
 * 这里挡的是「类名又回到没有规则」和「颜色写死」这两件已经发生过的事。
 */
const css = readFileSync(new URL('../../../../../capabilities/macro-research/ui/macro-indicator/macroIndicatorDrawer.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (selector: string): string => {
  const match = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} \\{([^}]*)\\}`, 'u').exec(css)
  expect(match, `${selector} 没有样式规则`).not.toBeNull()
  return match![1]!
}

describe('the expiry detail venue row has rules of its own', () => {
  it('lays the row out on its own line with the 4/8 spacing steps and no UA paragraph margin', () => {
    const row = rule('.mk-dayexpiry__venues')
    // 与 `.mk-dayexpiry` 同一块的第二行：占满一整行，不是并排的第二列。
    expect(row).toContain('flex-basis: 100%')
    expect(row).toContain('flex-wrap: wrap')
    // 间距落在主档（4 / 8）上，不是随手一个数。
    expect(row).toMatch(/gap: 4px 8px/u)
    // `<p>` 自带上下外边距：它会把这行推离数字块，必须归零（主档里的 0，不是「看着差不多」）。
    expect(row).toMatch(/margin: 0(?:;|\s)/u)
  })

  it('keeps the label a note and the link on an accent token', () => {
    expect(rule('.mk-dayexpiry__venues-label')).toContain('color: var(--muted)')
    expect(rule('.mk-dayexpiry__venue')).toContain('color: var(--accent)')
  })

  it('gives the link a visible focus ring, like every other link in this drawer', () => {
    const focus = rule('.mk-dayexpiry__venue:focus-visible')
    expect(focus).toContain('outline: 2px solid var(--accent)')
  })
})
