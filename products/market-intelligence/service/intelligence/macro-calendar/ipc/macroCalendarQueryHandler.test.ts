import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'

import { isMarketCalendarPage, marketCalendarPublicPolicy }
  from '../../../../contracts/macro/marketCalendarQueryContracts'
import { createStandardMonthPageReader } from '../marketCalendarStandardMonthPage'
import { createCalendarMonthLevelProviders } from '../macroCalendarMonthLevelProviders'
import { resolveStandardRowTitle } from '../../../wiring/calendarReadings'
import { registerMacroEconomicCalendarIpc } from './registerMacroEconomicCalendarIpc'

/**
 * **真机走的是这条：IPC 处理器**（Chief 2026-11-30）。前面那条真库用例直接调读口，绕过了这一层，
 * 于是「用例绿、页面坏」。处理器里有两处会把它变成 unavailable：入口的 `isMarketCalendarQuery`、
 * 出口的 `isMarketCalendarPage`，以及（曾经的）二次补月级字段把形状改坏。
 *
 * 本机一条命令复现：
 *   MACRO_CALENDAR_DB="$HOME/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite" \
 *   npx vitest run products/market-intelligence/service/intelligence/macro-calendar/ipc/macroCalendarQueryHandler.test.ts
 */
const databasePath = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`
const available = existsSync(databasePath)
const database = available ? new DatabaseSync(databasePath, { readOnly: true }) : undefined

const captureQueryHandler = (withMonthLevel: boolean) => {
  const reader = createStandardMonthPageReader({
    database: database!,
    resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale),
    dayNotes: () => ({ state: 'disabled', notes: [] })
  })
  let handler: ((payload: unknown) => Promise<unknown>) | undefined
  const register = (_productId: string, method: string, run: (payload: unknown) => Promise<unknown>) => {
    if (method === marketCalendarPublicPolicy.methods.query) handler = run
  }
  registerMacroEconomicCalendarIpc(
    register as never,
    {} as never, {} as never, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined,
    // 真机这一层是**有** month-level 供应商的：正是它的二次补字段把标准页改坏过。
    // **真实那份**：dayNotes + optionsExpiry + venueEvents 齐全（真机就是这么装配的）。
    withMonthLevel
      ? createCalendarMonthLevelProviders({
        database: database!,
        isDayNotesSourceEnabled: () => true,
        isOptionsExpirySourceEnabled: () => true
      })
      : undefined,
    { queryMonth: (payload: unknown) => reader.queryMonth(payload as never) }
  )
  return handler!
}

describe.skipIf(!available)('月格走 IPC 处理器也必须 available', () => {
  afterAll(() => database?.close())

  it.each(['2026-11', '2026-12'])('returns an available page for %s with the real clock', async (month) => {
    const query = { month, locale: 'zh' as const, asOf: new Date().toISOString() }
    const page = await captureQueryHandler(true)(query) as { state: string }
    expect(page.state).toBe('available')
    expect(isMarketCalendarPage(page, query)).toBe(true)
  })
})
