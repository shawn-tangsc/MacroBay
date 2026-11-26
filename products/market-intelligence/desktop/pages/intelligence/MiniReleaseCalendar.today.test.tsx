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
 * 「今天」那颗星（界面设计 §0.5 的星 + Chief 2026-11-26 的四条：星走 lucide、今天不再有专属底色、
 * 今天+短词不画可见 `+N`、图例同一颗星）。
 *
 * 五件事各钉一条：今天那格有星；`data-state='today'` 不再铺底色（选中另算）；今天+词没有可见角标
 * 但读屏仍报真实条数；星在红框那一格里不被压；图例用同一颗星、旧的空心圆没有残留。
 */
const text = macroIndicatorDrawerText['zh-CN']
const calendar = productText['zh-CN'].pages.intelligence.portal.calendar
const cellWords = calendar.holiday.cell
// 与既有月格用例同一读法：仓根相对路径（vitest 的 `import.meta.url` 在这里不是 file 协议）。
const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')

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
  it('marks today with the shared star icon and no background of its own', async () => {
    const view = await render()
    try {
      const today = view.cellOf('16')
      const star = today.querySelector('[data-today-star]')
      expect(star).not.toBeNull()
      // 图标出处只在 lucide 一处：是 svg，不是字符 `★`、也不是自绘 path。
      expect(star?.tagName.toLowerCase()).toBe('svg')
      expect(today.textContent).not.toContain('★')
      // 今天不再铺底色：那条 `background` 必须整条消失（选中另算，见下一条）。
      expect(styles).not.toMatch(/\[data-state='today'\]\s*\{[^}]*background\s*:/)
      // 今天日期号那条白/600 保留（Chief 明确「它不占底色」）。
      expect(styles).toMatch(/\[data-state='today'\]\s+em\s*\{[^}]*font-weight:\s*600/)
      // 选中态一个字节没动。
      expect(styles).toMatch(/\[aria-pressed='true'\]\s*\{[^}]*var\(--accent\)\s*12%/)
      expect(styles).toMatch(/\[aria-pressed='true'\]\s+em\s*\{[^}]*font-weight:\s*600/)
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
      // 今天这句也进可访问名（复用既有键，不新增）。
      expect(today.textContent).toContain(text.minicalLegend.today)
      // 星是装饰，读屏不念字形。
      expect(today.querySelector('[data-today-star]')?.getAttribute('aria-hidden')).toBe('true')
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
      const rule = styles.slice(styles.indexOf('.mk-today-star'), styles.indexOf('.mk-today-star') + 160)
      expect(rule).not.toContain('margin')
    } finally { await view.done() }
  })

  it('uses the same star in the legend and retires the hollow dot', async () => {
    const view = await render()
    try {
      const legend = view.host.querySelector('.mk-minical__lg')
      expect(legend?.textContent).toContain(text.minicalLegend.today)
      expect(legend?.querySelector('[data-today-star]')).not.toBeNull()
      expect(legend?.querySelector('.mk-mdot--today')).toBeNull()
      expect(styles).not.toContain('.mk-mdot--today')
    } finally { await view.done() }
  })
})
