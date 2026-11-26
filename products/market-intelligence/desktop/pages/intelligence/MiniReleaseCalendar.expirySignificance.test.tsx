// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { MiniReleaseCalendar } from './MiniReleaseCalendar'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 月格蓝条只给「重要到期」（用户 2026-11-26），以及本月「算不出重要性」那一句的显示条件。
 *
 * 三态只决定蓝条；当日列表不看它。句子只在**整月一条蓝条都没有**时出（架构师 2026-11-26）。
 */
const text = macroIndicatorDrawerText['zh-CN']
const calendar = productText['zh-CN'].pages.intelligence.portal.calendar
const unknownSentence = calendar.minicalExpiryScale.unavailable

const event = (day: string): MarketCalendarEvent => ({
  eventKey: `k-${day}`, title: '核心 CPI 年率', eventNameKey: 'US.CORE_CPI.NSA.YOY',
  countryCode: 'US', countryName: '美国', eventType: 'economic-indicator', importance: 'high',
  scheduledAt: `${day}T13:30:00.000Z`, consensus: null, providerPrevious: null, providerActual: null,
  source: '0xRouter', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

const render = async (optionsExpiry: readonly Readonly<{
  day: string; significance?: 'important' | 'not-important' | 'uncomputable'
}>[]) => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<MiniReleaseCalendar text={text} month="2026-11" today="2026-11-16"
    events={[event('2026-11-25')]} timeZone="UTC" now="2026-11-16T00:00:00.000Z" state="ready"
    refreshing={false} onSelectDay={() => undefined} onMonthChange={() => undefined} onRefresh={() => undefined}
    holidayMarkersOff={calendar.holiday.markersOff} holidayMarkersOffHelp={calendar.holiday.markersOffNote}
    holidayMarkersUnreadable={calendar.holiday.unreadable}
    holidayMarkersUnreadableHelp={calendar.holiday.note.unreadable}
    optionsExpiry={optionsExpiry} expiryScaleUnknown={unknownSentence} />))
  return { host, done: async () => { await act(async () => root.unmount()); host.remove() } }
}

const cellOf = (host: HTMLElement, day: string): HTMLElement => [...host.querySelectorAll('button.mk-minical__day')]
  .find((cell) => cell.querySelector('.mk-minical__day-head > em')?.textContent === day) as HTMLElement

describe('月格蓝条与「算不出重要性」', () => {
  it('draws the blue bar only on an important expiry day', async () => {
    const view = await render([
      { day: '2026-11-27', significance: 'important' },
      { day: '2026-11-28', significance: 'not-important' },
      { day: '2026-11-29', significance: 'uncomputable' }
    ])
    try {
      expect(cellOf(view.host, '27').getAttribute('data-cell-expiry')).toBe('true')
      expect(cellOf(view.host, '28').getAttribute('data-cell-expiry')).toBeNull()
      expect(cellOf(view.host, '29').getAttribute('data-cell-expiry')).toBeNull()
      // 有蓝条时不出现「算不出」那一句。
      expect(view.host.querySelector('[data-minical-expiry-unknown]')).toBeNull()
    } finally { await view.done() }
  })

  it('says the month has no importance marks only when nothing in the month is blue', async () => {
    const view = await render([
      { day: '2026-11-27', significance: 'uncomputable' },
      { day: '2026-11-28', significance: 'not-important' }
    ])
    try {
      expect(view.host.querySelector('[data-minical-expiry-unknown]')?.textContent).toBe(unknownSentence)
      // 整月只有一句。
      expect(view.host.querySelectorAll('[data-minical-expiry-unknown]')).toHaveLength(1)
    } finally { await view.done() }
  })

  it('stays silent when every entry is merely not-important (a judged conclusion, not a missing one)', async () => {
    const view = await render([{ day: '2026-11-27', significance: 'not-important' }])
    try {
      expect(view.host.querySelector('[data-minical-expiry-unknown]')).toBeNull()
    } finally { await view.done() }
  })

  it('allows two blue bars in one month: the rule is per day, not one per month', async () => {
    // 「当月最大」是按天判的；一个月里出现两个过线日（不同档或源把月拆成两次）时，
    // **不该**为了「一个月只标一次」把第二条去重掉——那是另一条规则，没人定过。
    const view = await render([
      { day: '2026-11-26', significance: 'important' },
      { day: '2026-11-27', significance: 'important' }
    ])
    try {
      expect(cellOf(view.host, '26').getAttribute('data-cell-expiry')).toBe('true')
      expect(cellOf(view.host, '27').getAttribute('data-cell-expiry')).toBe('true')
      // 两条蓝条都在时，那句「没标出」照旧不出。
      expect(view.host.querySelector('[data-minical-expiry-unknown]')).toBeNull()
    } finally { await view.done() }
  })

  it('leaves counts, order and every other mark untouched — the bar is the only difference', async () => {
    // 蓝条只加一个标记。同一天同一批事件，把重要性从「算不出」换成「重要」，
    // 除 `data-cell-expiry` 之外整块 DOM 必须一模一样：事件数、格子顺序、短词与其它标记都不许动。
    // 对照用 `not-important`（判过、静默）：换成 `uncomputable` 会多出「没标出」那一句，
    // 那是另一条规则，不是蓝条带来的差异。
    const withBar = await render([{ day: '2026-11-27', significance: 'important' }])
    const withoutBar = await render([{ day: '2026-11-27', significance: 'not-important' }])
    try {
      const strip = (html: string) => html.split(' data-cell-expiry="true"').join('')
      expect(strip(withBar.host.innerHTML)).toBe(strip(withoutBar.host.innerHTML))
      expect(cellOf(withBar.host, '27').getAttribute('data-cell-expiry')).toBe('true')
      expect(cellOf(withoutBar.host, '27').getAttribute('data-cell-expiry')).toBeNull()
    } finally { await withBar.done(); await withoutBar.done() }
  })
})
