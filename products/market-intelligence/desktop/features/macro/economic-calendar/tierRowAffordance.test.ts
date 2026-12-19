import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 档位行**可点**的那点反馈，取的是事件行那一处的值（界面设计 2026-11-26）。
 *
 * 口径：可点性靠 `pointer` + hover + focus 承担——静态字号与颜色不动（时刻与档位名仍 muted），
 * 不放大字、不加边框、不加第二套选中态。同一个可点行两种反馈，读者才不用重新学一遍。
 *
 * **它是样式表文本棘轮**：`vitest` 不处理 CSS，量不到计算值；渲染观感归界面设计与用户。
 * 但它断的是「**同一个值**」而不是「某个写死的字符串」——事件行的 hover 换了色，这里就红，
 * 不会留下一份看起来对、实际已经漂了的第二套反馈。
 */
const css = readFileSync(new URL('../../../../../../capabilities/event-watch/ui/economic-calendar/economicCalendar.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//gu, '')

const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/gu)].map((match) => ({
  selectors: match[1]!.split(',').map((selector) => selector.trim()),
  body: match[2]!
}))

const declaration = (body: string, property: string): string | undefined =>
  new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`, 'u').exec(body)?.[1]?.trim()

/** 命中「选择器列表里正好有这一条」的规则体（合并选择器很常见，不能按整串匹配）。 */
const bodyOf = (selector: string): string | undefined =>
  rules.find((rule) => rule.selectors.includes(selector))?.body

describe('the tier row advertises that it can be opened', () => {
  it('hovers with the same background the event row uses', () => {
    const eventHover = declaration(bodyOf('.mi-economic-calendar__event:hover') ?? '', 'background')
    expect(eventHover).toBe('color-mix(in srgb, var(--mi-economic-lime) 10%, var(--mi-economic-surface))')
    expect(declaration(bodyOf('button.mi-economic-calendar__tier-row:hover') ?? '', 'background'))
      .toBe(eventHover)
  })

  it('focuses with the same ring the event row uses', () => {
    const eventFocus = bodyOf('.mi-economic-calendar__event:focus-visible') ?? ''
    const tierFocus = bodyOf('button.mi-economic-calendar__tier-row:focus-visible') ?? ''
    expect(declaration(tierFocus, 'outline')).toBe(declaration(eventFocus, 'outline'))
    expect(declaration(tierFocus, 'outline-offset')).toBe(declaration(eventFocus, 'outline-offset'))
    expect(declaration(tierFocus, 'outline')).toBe('2px solid var(--mi-economic-lime)')
  })

  it('keeps the static type and colour untouched: no size, border or second pressed state', () => {
    const row = bodyOf('button.mi-economic-calendar__tier-row') ?? ''
    // 可点性不靠放大字、不加边框（`border: 0` 是按钮 reset，必须留）；选中态仍是「没有」。
    for (const forbidden of ['font-size', 'font-weight', 'border-radius']) {
      expect(row, `档位行不许有 ${forbidden}`).not.toContain(forbidden)
    }
    expect(row).toContain('border: 0')
    // 去掉那条 reset 之后，这一行里不许再有任何 border 声明——可点性不靠一道边框。
    expect(row.replace(/border:\s*0\s*;?/u, '')).not.toContain('border')
    expect(css).not.toContain('button.mi-economic-calendar__tier-row[aria-pressed')
  })
})