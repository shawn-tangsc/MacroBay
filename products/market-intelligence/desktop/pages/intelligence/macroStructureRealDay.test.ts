import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { readStandardCalendarMonth } from '../../../service/intelligence/macro-calendar/marketCalendarStandardMonthRead'
import { standardRowsToMarketEvents } from '../../../service/intelligence/macro-calendar/marketCalendarStandardEventAdapter'
import { resolveStandardRowTitle } from '../../../service/wiring/calendarReadings'
import { dayGroups } from './macroIndicatorDrawerModel'

/**
 * 真库两条判据（Chief 2026-11-30，不让用户当验证工具）：
 * ① 12-18 点开后有一组「市场结构日」，恰好三条名字，且不在「其余」里重复；
 * ② 11-27 只有来源给的半日市（early-close 13:00），我们规则没有重复生成第二条。
 */
const path = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`
const available = existsSync(path)
const database = available ? new DatabaseSync(path, { readOnly: true }) : undefined

const dayGroupsOf = (month: string, day: string) => {
  const rows = readStandardCalendarMonth(database!, { month, limit: 5_000 })
  const events = standardRowsToMarketEvents(rows, { locale: 'zh', resolveTitle: (r, l) => resolveStandardRowTitle(r, l as 'zh' | 'en') })
  const onDay = events.filter((e) => e.scheduledAt.startsWith(day))
  return { onDay, groups: dayGroups(onDay, day, 'Asia/Shanghai', '第{index}/{total}条',
    (n) => `其余 ${n} 条`, (t, n) => `${t}级 ${n} 条`, (n) => `高重要性 ${n} 条`, (n) => `期权到期 ${n} 条`, (n) => `市场结构日 ${n} 条`) }
}

describe.skipIf(!available)('规则日程：真库两天', () => {
  it('shows exactly one 市场结构日 group on 12-18 with the three names', () => {
    const { groups } = dayGroupsOf('2026-12', '2026-12-18')
    const structure = groups.find((g) => g.key === 'market-structure')
    expect(structure).toBeDefined()
    expect(structure!.items).toHaveLength(3)
    const ev = (item: unknown) => (item as { event?: { title?: string; eventNameKey?: string } }).event
    const titles = structure!.items.map((item) => ev(item)?.title ?? '')
    expect(titles).toEqual(expect.arrayContaining(['四巫日', '指数季度调整', '纳指年度重排']))
    // 不在「其余」里重复。
    const rest = groups.find((g) => g.key === 'rest')
    expect((rest?.items ?? []).some((item) => ev(item)?.eventNameKey === 'evt.quad-witching')).toBe(false)
  })

  it('keeps the Thanksgiving-next-day half day to the source marker only', () => {
    const { onDay } = dayGroupsOf('2026-11', '2026-11-27')
    const ours = onDay.filter((e) => e.eventNameKey === 'evt.half-day-thanksgiving-next')
    expect(ours).toEqual([])
    const notes = database!.prepare('select note_kind, close_local from mi_calendar_day_notes where day = ?').all('2026-11-27') as any[]
    expect(notes.some((n) => n.note_kind === 'early-close' && n.close_local === '13:00')).toBe(true)
  })
})
