import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'

import { isMarketCalendarPage } from '../../../contracts/macro/marketCalendarQueryContracts'
import { createStandardMonthPageReader } from './marketCalendarStandardMonthPage'
import { resolveStandardRowTitle } from '../../wiring/calendarReadings'

/**
 * **真库整月过页面校验**（Chief 2026-11-30）：切换月格数据源时，事件级用例全绿而真机整页被判
 * 「读不到」——因为出口 `isMarketCalendarPage` 走的是 `marketExact`，白名单漏一个字段就整页非法。
 * 造三条夹具永远发现不了这件事，所以这条用例直接吃真库副本。
 *
 * 本机一条命令复现：
 *   MACRO_CALENDAR_DB="$HOME/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite" \
 *   npx vitest run products/market-intelligence/service/intelligence/macro-calendar/marketCalendarRealMonthPage.test.ts
 *
 * 路径不存在（CI、别人机器）就跳过——它验的是「真实数据形状」，没有真库时没有可验的东西。
 */
const databasePath = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`
const available = existsSync(databasePath)

describe.skipIf(!available)('真库整月页必须通过出口校验', () => {
  const database = available ? new DatabaseSync(databasePath, { readOnly: true }) : undefined
  afterAll(() => database?.close())

  const reader = () => createStandardMonthPageReader({
    database: database!,
    resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale),
    dayNotes: () => ({ state: 'disabled', notes: [] })
  })

  it.each(['2026-11', '2026-12'])('passes isMarketCalendarPage for %s with the real clock', (month) => {
    const query = { month, locale: 'zh' as const, asOf: new Date().toISOString() }
    const page = reader().queryMonth(query)
    // 整页合法：`state` 必须是 available，而且出口白名单认每一行（feed id 当来源名、
    // 漏 releaseDates/releaseCount 都会在这里变红）。
    expect(page.state).toBe('available')
    expect(isMarketCalendarPage(page, query)).toBe(true)
  })
})
