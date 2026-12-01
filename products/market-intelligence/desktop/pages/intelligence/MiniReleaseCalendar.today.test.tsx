// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote, MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { MiniReleaseCalendar } from './MiniReleaseCalendar'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 「今天」那颗星（裁定 2026-11-26：星走 lucide、今天不再有专属底色、今天+短词不画可见 `+N`
 * 但读屏仍报真实条数、图例换同一颗星、`.mk-mdot--today` 不留死规则、只用 token）。
 *
 * 五件事各钉一条：今天那格有星且不是字符；`data-state='today'` 不再铺底色（选中另算）；
 * 今天+短词时可见角标不画而条数照报、没有短词时照印；星在红框那格里不被压；
 * 图例用同一颗星、旧的空心圆没有残留。
 */
const text = macroIndicatorDrawerText['zh-CN']
const calendar = productText['zh-CN'].pages.intelligence.portal.calendar
const cellWords = calendar.holiday.cell
// 与既有月格用例同一读法：仓根相对路径（vitest 的 `import.meta.url` 在这里不是 file 协议）。
const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
/** 取一条规则的全部声明，取不到就空串——规则改名时下游断言会红，而不是静默通过。 */
const ruleOf = (selector: string): string => {
  const start = styles.indexOf(selector)
  if (start < 0) return ''
  const open = styles.indexOf('{', start)
  const close = styles.indexOf('}', open)
  return styles.slice(open + 1, close)
}

let daySeq = 0
const event = (day: string, name = '核心 CPI 年率'): MarketCalendarEvent => ({
  eventKey: `${name}-${day}-${daySeq++}`, title: name, eventNameKey: 'US.CORE_CPI.NSA.YOY',
  countryCode: 'US', countryName: '美国',
  eventType: 'economic-indicator', importance: 'high', scheduledAt: `${day}T13:30:00.000Z`,
  consensus: null, providerPrevious: null, providerActual: null,
  source: '0xRouter', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)
const note = (day: string, overrides: Partial<MarketCalendarDayNote> = {}): MarketCalendarDayNote =>
  ({ day, ...overrides }) as MarketCalendarDayNote

const render = async (options: Readonly<{
  dayNotes?: readonly MarketCalendarDayNote[]
  events?: readonly MarketCalendarEvent[]
}> = {}) => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<MiniReleaseCalendar text={text} month="2026-11" today="2026-11-16"
    events={options.events ?? [event('2026-11-25')]} timeZone="UTC" now="2026-11-16T00:00:00.000Z" state="ready"
    refreshing={false} cellWords={cellWords}
    {...(options.dayNotes === undefined ? {} : { dayNotes: options.dayNotes, dayNotesState: 'available' as const })}
    holidayMarkersOff={calendar.holiday.markersOff} holidayMarkersOffHelp={calendar.holiday.markersOffNote}
    holidayMarkersUnreadable={calendar.holiday.unreadable}
    holidayMarkersUnreadableHelp={calendar.holiday.note.unreadable}
    moreCapped={calendar.minicalMoreCapped}
    onSelectDay={() => undefined} onMonthChange={() => undefined} onRefresh={() => undefined} />))
  const cellOf = (day: string): HTMLElement => [...host.querySelectorAll('button.mk-minical__day')]
    .find(cell => cell.querySelector('.mk-minical__day-head > em')?.textContent === day) as HTMLElement
  return { host, cellOf, done: async () => { await act(async () => root.unmount()); host.remove() } }
}

describe('今天那颗星', () => {
  it('marks today with the icon-library star and no background of its own', async () => {
    const view = await render()
    try {
      const today = view.cellOf('16')
      const star = today.querySelector('[data-today-star]')
      expect(star).not.toBeNull()
      // 图标出处只在 lucide 一处：是 lucide 的 svg，不是字符 `★`、也不是自绘 path。
      expect(star?.tagName.toLowerCase()).toBe('svg')
      expect(star?.getAttribute('class')).toContain('lucide-star')
      expect(today.textContent).not.toContain('★')
      // 实心靠 `strokeWidth={0}`（出 `stroke-width="0"`）；颜色**一个通道**：svg 取 currentColor，
      // 样式表只写 `color: var(--danger)`（Chief 2026-11-26 裁决），并按 `check:danger-color` 的
      // 流程登记在基线里——不给 `fill:` 另开一条「换属性就绕开门禁」的路。
      expect(star?.getAttribute('stroke-width')).toBe('0')
      expect(star?.getAttribute('fill')).toBe('currentColor')
      expect(today.querySelectorAll('[data-today-star]')).toHaveLength(1)
      expect(ruleOf('.mk-today-star {')).toMatch(/color: var\(--danger\)/)
      expect(ruleOf('.mk-today-star {')).not.toMatch(/fill:/)
      // **星在日期号左边**（用户原话「就在日期数字左边」）。这一条钉的是 DOM 顺序：
      // 只钉「有星」时方向反了也不会红——2026-11-26 就是这样漏过一轮的。
      const date = today.querySelector('.mk-minical__day-head > em')!
      expect(star!.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(date.compareDocumentPosition(star!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
      // 星是装饰：读屏不念字形，「今天」由那句视觉隐藏文本承担。
      expect(star?.getAttribute('aria-hidden')).toBe('true')
      expect(today.querySelector('[data-cell-today]')?.textContent).toBe(text.minicalLegend.today)
      // 今天不再铺底色：`[data-state='today']` 那条只剩日期号的白与字重，没有 background。
      expect(ruleOf(".mk-minical__day[data-state='today'] {")).not.toMatch(/background/)
      expect(ruleOf(".mk-minical__day[data-state='today'] em {")).toMatch(/font-weight: 600/)
      // 选中态一个字节没动（裁定 ②）：12% 满格底与日期号 600 都在。
      expect(ruleOf(".mk-minical__day[aria-pressed='true'] {")).toMatch(/var\(--accent\) 12%/)
      expect(ruleOf(".mk-minical__day[aria-pressed='true'] em {")).toMatch(/font-weight: 600/)
    } finally { await view.done() }
  })

  it('hides the +N badge on today with a word but still reports the real count to the screen reader', async () => {
    const many = (day: string, count: number): readonly MarketCalendarEvent[] =>
      Array.from({ length: count }, (_, index) => event(day, `事件${index}`))
    const view = await render({
      dayNotes: [note('2026-11-16', { closed: { exchange: 'XNYS', dayType: 'full' } })],
      events: many('2026-11-16', 13)
    })
    try {
      const today = view.cellOf('16')
      // 短词不缩、不截，星不吃角标：可见的 `+N` 只是不画。
      expect(today.querySelector('[data-cell-word]')?.textContent).toBe(cellWords.closed)
      expect(today.querySelector('.mk-mcell__more')).toBeNull()
      // 条数没丢：`minicalMoreAria` 仍在可访问名里，报 10 条未显示。
      expect(today.textContent).toContain(text.minicalMoreAria.replace('{count}', '10'))
      expect(today.querySelector('[data-cell-more-aria]')).not.toBeNull()
    } finally { await view.done() }
  })

  it('still prints the real count on today when there is no word', async () => {
    const many = (day: string, count: number): readonly MarketCalendarEvent[] =>
      Array.from({ length: count }, (_, index) => event(day, `事件${index}`))
    const view = await render({ events: many('2026-11-16', 13) })
    try {
      const today = view.cellOf('16')
      // 没有短词的日子照印真实数：整格 103px，星 + 日期号 + 角标三样排得下。
      expect(today.querySelector('.mk-mcell__more')?.textContent).toContain('+10')
    } finally { await view.done() }
  })

  it('keeps the star inside the holiday frame on a today + closed cell', async () => {
    const view = await render({
      dayNotes: [note('2026-11-16', { closed: { exchange: 'XNYS', dayType: 'full' } })]
    })
    try {
      const today = view.cellOf('16')
      expect(today.getAttribute('data-holiday-marker')).toBe('true')
      const star = today.querySelector('[data-today-star]')
      expect(star).not.toBeNull()
      expect(star?.closest('[data-holiday-marker]')).toBe(today)
      // 星不加 margin：间距由日期行自己的 gap 决定，改一边不会两边都动。
      expect(ruleOf('.mk-today-star {')).not.toMatch(/margin/)
      // 颜色只走 token、一个通道（`color` + `fill="currentColor"`），不写色值。
      expect(ruleOf('.mk-today-star {')).toMatch(/color: var\(--danger\)/)
      expect(ruleOf('.mk-today-star {')).not.toMatch(/fill: var\(--danger\)/)
    } finally { await view.done() }
  })

  it('uses the same star in the legend and retires the hollow dot', async () => {
    const view = await render()
    try {
      const legend = view.host.querySelector('.mk-minical__lg')
      expect(legend?.textContent).toContain(text.minicalLegend.today)
      expect(legend?.querySelector('[data-today-star]')).not.toBeNull()
      expect(legend?.querySelector('.mk-mdot--today')).toBeNull()
      // 死规则不留：样式表里不能再有 `.mk-mdot--today`。
      expect(styles).not.toContain('.mk-mdot--today')
    } finally { await view.done() }
  })
})
