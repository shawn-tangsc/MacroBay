import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { readStandardCalendarMonth } from '../../../service/intelligence/macro-calendar/marketCalendarStandardMonthRead'
import { standardRowsToMarketEvents } from '../../../service/intelligence/macro-calendar/marketCalendarStandardEventAdapter'
import { ensureCalendarStandardTables, upsertCalendarStandardRow }
  from '../../../service/intelligence/macro-calendar/marketCalendarStandardTable'
import { filterVisibleByTier } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { resolveStandardRowTitle } from '../../../service/wiring/calendarReadings'
import { buildWeeks, groupByDay } from './MiniReleaseCalendar'

/**
 * **月格露名的端到端判据**（Chief 2026-11-30）：真 SQLite → 标准表月读 → 适配成事件 →
 * `groupByDay`/`buildWeeks` → `filterVisibleByTier`，一路不 mock 中间任何一层。
 *
 * 为什么必须整条链：每一段单独看都对（行在库里、码带得出来、格子放得下），但真机就是不显示；
 * 逐段推断已经三次给出「看着对、界面上没发生」。这条用例是唯一能把「代码错」和「跑的不是这份代码」
 * 分开的东西。
 *
 * 时区按读者设置（Asia/Shanghai）：
 * - `US.FOMC.2026-12-09`（00:00Z）落在 **12-09 早上 8 点**这一格；
 * - `evt.monetary-policy-statement`（19:00Z）落在 **12-10 凌晨 3 点**，不是 12-09。
 */
const seed = (rows: readonly Readonly<Record<string, unknown>>[]): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  for (const row of rows) upsertCalendarStandardRow(database, row as never)
  return database
}

const base = {
  countryCode: 'US', timePrecision: 'minute' as const, status: 'published' as const,
  valuesJson: '{"actual":"3.3%"}', valueState: 'present' as const,
  sourceProviderId: 'macro-calendar-bea', sourceEventId: 'US.PCE.2026-10', parserVersion: 'v1',
  observedAt: '2026-11-25T13:31:00.000Z', firstSeenAt: '2026-11-25T13:31:00.000Z', identityKind: 'code' as const
}

const cellOf = (database: DatabaseSync, month: string, day: string, now: string) => {
  const rows = readStandardCalendarMonth(database, { month, limit: 5_000 })
  const events = standardRowsToMarketEvents(rows, {
    locale: 'zh', resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale as 'zh' | 'en')
  })
  const weeks = buildWeeks(month, groupByDay(events, 'Asia/Shanghai', now))
  const cell = weeks.flat().find((candidate) => candidate.dateKey === day)
  const items = cell?.items ?? []
  return filterVisibleByTier(items.map((item) => ({ metricKey: item.metricKey, item })), { maximumVisible: 4 })
}

describe('月格露名：从标准行一路到格子里那一格', () => {
  it('names the FOMC decision on 12-09 and the statement on 12-10 in the reader time zone', () => {
    const database = seed([
      // 官方议息行：源内身份、只有日期、没有时刻（官方源不给时间）。
      { ...base, metricKey: 'US.FOMC.2026-12-09', identityKind: 'source', periodKey: '2026-12-09',
        scheduledDate: '2026-12-09', scheduledAt: undefined, timePrecision: 'date',
        eventType: 'central-bank-activity', valuesJson: '{}', valueState: 'missing', status: 'scheduled',
        sourceProviderId: 'macro-calendar-fed' },
      // 声明 19:00Z：读者时区下落在 12-10 凌晨。
      { ...base, metricKey: 'evt.monetary-policy-statement', periodKey: '2026-12-09',
        scheduledDate: '2026-12-09', scheduledAt: '2026-12-09T19:00:00.000Z',
        eventType: 'central-bank-activity', valuesJson: '{}', valueState: 'missing', status: 'scheduled',
        sourceProviderId: 'narwhal' },
      // 两条一级指标占名字位：决议类不许被它们挤掉。
      { ...base, metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-12', scheduledDate: '2026-12-09',
        scheduledAt: '2026-12-09T13:30:00.000Z' },
      { ...base, metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-11', scheduledDate: '2026-12-09',
        scheduledAt: '2026-12-09T13:30:00.000Z' }
    ])
    const ninth = cellOf(database, '2026-12', '2026-12-09', '2026-11-30T01:00:00.000Z')
    expect(ninth.visible.map((item) => item.name)).toContain('议息会议')
    const tenth = cellOf(database, '2026-12', '2026-12-10', '2026-11-30T01:00:00.000Z')
    expect(tenth.visible.map((item) => item.name)).toContain('政策声明')
  })
})
