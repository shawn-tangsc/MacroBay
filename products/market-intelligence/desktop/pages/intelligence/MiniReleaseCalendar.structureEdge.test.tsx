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
 * **结构日左缘为什么画不出来**（用户 2026-11-30 真机：「11-27 格子上没有」）。
 *
 * 真因不是数据：库里 `evt.black-friday` 在、当日列表也有「市场结构日 · 1 条 · 黑色星期五」。
 * 是**两条标记抢同一个 `box-shadow`**——红框那条
 * `.mk-minical__day[data-holiday-marker='true']`（特异性 0,2,0）压过
 * `[data-cell-structure]`（0,1,0），11-27 既是半日市（红框）又是黑五（左缘），左缘整条被盖掉。
 * 一个属性只存得下一套值，所以左缘改成**独立元素**，与红框、橘条、蓝条各占各的通道。
 *
 * 三条：① 同格两件事都在（红框属性 + 左缘元素），且左缘不再来自 `box-shadow` 通道；
 * ② 距今天超过 30 天的结构日不画左缘（宁可不提前标，也不许压过一级指标）；
 * ③ 普通发布日不画左缘。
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
const calendarEvent = (day: string, eventNameKey: string, title: string): MarketCalendarEvent => ({
  eventKey: `${eventNameKey}-${day}-${daySeq++}`, title, eventNameKey,
  countryCode: 'US', countryName: '美国',
  eventType: eventNameKey.startsWith('evt.') ? 'financial-event' : 'economic-indicator',
  importance: 'high', scheduledAt: `${day}T13:30:00.000Z`,
  consensus: null, providerPrevious: null, providerActual: null,
  source: 'macro-structure-rule', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)
const blackFriday = (day: string): MarketCalendarEvent => calendarEvent(day, 'evt.black-friday', '黑色星期五')
const ordinary = (day: string): MarketCalendarEvent => calendarEvent(day, 'US.CORE_CPI.NSA.YOY', '核心 CPI 年率')
/** 来源给的半日市（红框走的是这一路，与结构日完全独立）。 */
const halfDay = (day: string): MarketCalendarDayNote =>
  ({ day, earlyClose: { exchange: 'XNYS', closeLocal: '13:00' } }) as MarketCalendarDayNote

const render = async (options: Readonly<{
  events: readonly MarketCalendarEvent[]
  dayNotes?: readonly MarketCalendarDayNote[]
  today: string
  month?: string
  timeZone?: string
}>): Promise<Readonly<{ cellOf: (day: string) => HTMLElement; done: () => Promise<void> }>> => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<MiniReleaseCalendar text={text} month={options.month ?? '2026-11'} today={options.today}
    events={options.events} timeZone={options.timeZone ?? 'UTC'} now="2026-11-30T00:00:00.000Z" state="ready"
    refreshing={false} cellWords={cellWords}
    {...(options.dayNotes === undefined ? {} : { dayNotes: options.dayNotes, dayNotesState: 'available' as const })}
    holidayMarkersOff={calendar.holiday.markersOff} holidayMarkersOffHelp={calendar.holiday.markersOffNote}
    holidayMarkersUnreadable={calendar.holiday.unreadable}
    holidayMarkersUnreadableHelp={calendar.holiday.note.unreadable}
    moreCapped={calendar.minicalMoreCapped}
    onSelectDay={() => undefined} onMonthChange={() => undefined} onRefresh={() => undefined} />))
  const cellOf = (day: string): HTMLElement => [...host.querySelectorAll('button.mk-minical__day')]
    .find(cell => cell.querySelector('.mk-minical__day-head > em')?.textContent === day) as HTMLElement
  return { cellOf, done: async () => { await act(async () => root.unmount()); host.remove() } }
}

describe('结构日左缘与半日市红框各画各的', () => {
  it('半日市 + 黑五同一天：红框在、左缘也在（左缘不再走 box-shadow 那条通道）', async () => {
    const view = await render({ events: [blackFriday('2026-11-27')], dayNotes: [halfDay('2026-11-27')], today: '2026-11-30' })
    try {
      const cell = view.cellOf('27')
      // ① 来源给的半日市：四边红框（`data-holiday-marker` + `box-shadow: inset` 那条规则原样）。
      expect(cell.getAttribute('data-holiday-marker')).toBe('true')
      expect(ruleOf(".mk-minical__day[data-holiday-marker='true'] {")).toMatch(/box-shadow: inset 0 0 0 1px var\(--danger\)/)
      // ② 结构日：独立元素画左缘。以前它和红框抢 `box-shadow`，11-27 这格直接被红框盖掉。
      const edge = cell.querySelector('.mk-mcell__structure-edge')
      expect(edge).not.toBeNull()
      expect(edge?.getAttribute('aria-hidden')).toBe('true')
      // 独立元素 + 绝对定位：不与红框、橘条、蓝条任何一条共用一个属性。
      expect(ruleOf('.mk-mcell__structure-edge {')).toMatch(/position: absolute/)
      expect(ruleOf('.mk-mcell__structure-edge {')).toMatch(/left: 1px/)
      expect(ruleOf('.mk-mcell__structure-edge {')).toMatch(/width: 2px/)
      expect(ruleOf('.mk-mcell__structure-edge {')).toMatch(/background: var\(--text-secondary\)/)
      // 棘轮：结构日**不许**再回到 `box-shadow` 通道（那条通道已经有三样，第四样必被盖）。
      expect(styles).not.toContain('[data-cell-structure]')
    } finally { await view.done() }
  })

  it('距今天超过 30 天的结构日不画左缘，红框照旧', async () => {
    // 11-27 距 2026-10-01 有 57 天：一年后的日期不提前标，宁可不画。
    const view = await render({ events: [blackFriday('2026-11-27')], dayNotes: [halfDay('2026-11-27')], today: '2026-10-01' })
    try {
      const cell = view.cellOf('27')
      expect(cell.querySelector('.mk-mcell__structure-edge')).toBeNull()
      expect(cell.getAttribute('data-holiday-marker')).toBe('true')
    } finally { await view.done() }
  })

  it('30 天窗内（第 30 天）仍然画：边界不靠「差不多」', async () => {
    // 2026-10-28 到 11-27 正好 30 天。
    const view = await render({ events: [blackFriday('2026-11-27')], today: '2026-10-28' })
    try {
      expect(view.cellOf('27').querySelector('.mk-mcell__structure-edge')).not.toBeNull()
    } finally { await view.done() }
  })

  it('普通发布日不画左缘', async () => {
    const view = await render({ events: [ordinary('2026-11-25')], today: '2026-11-30' })
    try {
      expect(view.cellOf('25').querySelector('.mk-mcell__structure-edge')).toBeNull()
    } finally { await view.done() }
  })
})

/** 日期型（`time_precision='date'`）：表示「那一天发生的事」，不是某个时刻。 */
const dateOnly = (day: string, eventNameKey: string, title: string): MarketCalendarEvent =>
  ({ ...calendarEvent(day, eventNameKey, title), scheduledAt: `${day}T00:00:00.000Z`, timePrecision: 'date' }) as MarketCalendarEvent

describe('日期型事件按自己的日历日归格', () => {
  /**
   * 用户时区换成美东后，12-18 的四巫日不许掉到 12-17（Chief 2026-12-01 定）；
   * 而**有时刻**的发布仍旧跟着读者时区走——两件事必须同时成立，只钉一半会把时间型事件也钉死。
   */
  it('美东：四巫日仍在 12-18，有时刻的发布照常移到 12-17', async () => {
    const events = [
      dateOnly('2026-12-18', 'evt.quad-witching', '四巫日'),
      // 12-18 02:00Z：美东是 12-17 21:00，上海是 12-18 10:00。
      { ...calendarEvent('2026-12-18', 'US.CORE_CPI.NSA.YOY', '核心 CPI 年率'), scheduledAt: '2026-12-18T02:00:00.000Z' } as MarketCalendarEvent
    ]
    const ny = await render({ events, today: '2026-12-01', month: '2026-12', timeZone: 'America/New_York' })
    try {
      expect(ny.cellOf('18').querySelector('.mk-mcell__structure-edge')).not.toBeNull()
      expect(ny.cellOf('17').querySelector('.mk-mcell__structure-edge')).toBeNull()
      expect(ny.cellOf('17').textContent).toContain('核心 CPI 年率')
      expect(ny.cellOf('18').textContent).not.toContain('核心 CPI 年率')
    } finally { await ny.done() }
  })

  it('上海：四巫日与那条有时刻的发布同在 12-18', async () => {
    const events = [
      dateOnly('2026-12-18', 'evt.quad-witching', '四巫日'),
      { ...calendarEvent('2026-12-18', 'US.CORE_CPI.NSA.YOY', '核心 CPI 年率'), scheduledAt: '2026-12-18T02:00:00.000Z' } as MarketCalendarEvent
    ]
    const shanghai = await render({ events, today: '2026-12-01', month: '2026-12', timeZone: 'Asia/Shanghai' })
    try {
      expect(shanghai.cellOf('18').querySelector('.mk-mcell__structure-edge')).not.toBeNull()
      expect(shanghai.cellOf('18').textContent).toContain('核心 CPI 年率')
    } finally { await shanghai.done() }
  })
})
