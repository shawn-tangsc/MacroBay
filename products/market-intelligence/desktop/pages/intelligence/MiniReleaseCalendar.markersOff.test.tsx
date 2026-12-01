// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { MiniReleaseCalendar } from './MiniReleaseCalendar'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 「休市标记已关闭」是**视图级一句话**，不是日标记（定稿表 `holiday.markersOff` / `.markersOffNote`）。
 *
 * 三条判据（Chief 2026-11-25 派的那一笔）：
 * 1. `disabled` 出现一次——整个 mini 日历只有一处，不管这个月有几天；
 * 2. `available` / 缺省不出现——源开着或这次没带这个字段，一个字都不多说；
 * 3. 任何一天都不出现成日标记——月格里一天都不画，那天和普通日完全一样。
 *
 * 为什么钉这条：源一关，月格里那天和普通日一样、当日列表只剩「0 条」，读者会自己编原因。
 * 这句只交代「是你自己关的」，所以它必须只有一处——当成日标记铺 28–31 行就是噪音。
 */
const text = macroIndicatorDrawerText['zh-CN']
/**
 * 句子**只有一个来源**：产品文案表那对键（看板那张卡读同一对键）。抽屉的文案模块里没有副本，
 * 否则改一句只改一半——这条是那句「模块可以各有一份，句子不能各写一份」的判据。
 */
const holiday = productText['zh-CN'].pages.intelligence.portal.calendar.holiday

const event = (): MarketCalendarEvent => ({
  eventKey: 'US.CORE_CPI.NSA.YOY', title: '核心 CPI 年率', eventNameKey: 'US.CORE_CPI.NSA.YOY',
  countryCode: 'US', countryName: '美国',
  eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-11-25T13:30:00.000Z',
  consensus: null, providerPrevious: null, providerActual: null,
  source: '0xRouter', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

const render = async (dayNotesState?: 'available' | 'unavailable' | 'disabled') => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<MiniReleaseCalendar text={text} month="2026-11" today="2026-11-16"
    events={[event()]} timeZone="UTC" now="2026-11-16T00:00:00.000Z" state="ready" refreshing={false}
    {...(dayNotesState === undefined ? {} : { dayNotesState })}
    holidayMarkersOff={holiday.markersOff} holidayMarkersOffHelp={holiday.markersOffNote}
    holidayMarkersUnreadable={holiday.unreadable} holidayMarkersUnreadableHelp={holiday.note.unreadable}
    onSelectDay={() => undefined} onMonthChange={() => undefined} onRefresh={() => undefined} />))
  return {
    host,
    done: async () => { await act(async () => root.unmount()); host.remove() }
  }
}

/** 一句话在整棵树里出现几次（文本节点计数，不看属性）。 */
const occurrences = (host: HTMLElement, sentence: string): number =>
  (host.textContent ?? '').split(sentence).length - 1

describe('the mini calendar says once that holiday markers are off', () => {
  it('shows the sentence exactly once when the source is turned off, and never per day', async () => {
    const view = await render('disabled')
    try {
      // 一处：标题行那一处。
      expect(view.host.querySelectorAll('[data-minical-markers-off]')).toHaveLength(1)
      expect(view.host.querySelector('[data-minical-markers-off]')?.textContent).toContain(holiday.markersOff)
      // 整棵树里也只出现一次：30 个格子里一处都没有。
      expect(occurrences(view.host, holiday.markersOff)).toBe(1)
      // 不落进任何一天：格子（原生 button）与当月列表都不携带这句话。
      for (const cell of view.host.querySelectorAll('button')) {
        expect(cell.textContent ?? '').not.toContain(holiday.markersOff)
      }
      // 那颗 ⓘ 恰好一颗，浮层里放原委那一句。
      const info = view.host.querySelectorAll('[data-minical-markers-off] button')
      expect(info).toHaveLength(1)
      await act(async () => (info[0] as HTMLButtonElement).click())
      expect(document.body.textContent ?? '').toContain(holiday.markersOffNote)
    } finally { await view.done() }
  })

  it('says nothing when the markers are available', async () => {
    const view = await render('available')
    try {
      expect(view.host.querySelector('[data-minical-markers-off]')).toBeNull()
      expect(occurrences(view.host, holiday.markersOff)).toBe(0)
    } finally { await view.done() }
  })

  it('says nothing when this read did not carry the field at all', async () => {
    const view = await render(undefined)
    try {
      expect(view.host.querySelector('[data-minical-markers-off]')).toBeNull()
      expect(occurrences(view.host, holiday.markersOff)).toBe(0)
    } finally { await view.done() }
  })

  it('keeps the sentence out of the drawer copy module, so there is one source', () => {
    // 抽屉自己的文案表里不许再有一份：有副本就一定会有人只改一半。
    expect('holiday' in macroIndicatorDrawerText['zh-CN']).toBe(false)
    expect('holiday' in macroIndicatorDrawerText['en-US']).toBe(false)
  })

  it('does not turn the sentence into an unreadable-data state', async () => {
    // 读者自己关的源，不是读失败：`unavailable` 那句「读不到」不许出现。
    const view = await render('disabled')
    try {
      expect(view.host.textContent ?? '').not.toContain(text.minicalUnavailable)
    } finally { await view.done() }
  })
})