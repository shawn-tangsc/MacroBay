import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'

import { isMarketCalendarPage, marketCalendarPublicPolicy }
  from '../../../../contracts/macro/marketCalendarQueryContracts'
import { createStandardMonthPageReader } from '../marketCalendarStandardMonthPage'
import { resolveStandardRowTitle } from '../../../wiring/calendarReadings'
import { registerMacroEconomicCalendarIpc } from './registerMacroEconomicCalendarIpc'

/**
 * **翻完整个月、逐页校验**（Chief 2026-11-30）：之前只验首页，第 6 页上带 `hierarchy` 的四条事件
 * 让整页非法，用例一路绿、真机一路回落。这条用例从一个 payload 起，按 `nextCursor` 翻到最后一页，
 * **每一页**都断言 available 且过出口校验，并报出总页数与总事件数。
 *
 * 本机复现：MACRO_CALENDAR_DB=... npx vitest run marketCalendarQueryAllPages.test.ts
 */
const databasePath = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`
const available = existsSync(databasePath)
const database = available ? new DatabaseSync(databasePath, { readOnly: true }) : undefined

const queryHandler = () => {
  const reader = createStandardMonthPageReader({
    database: database!,
    resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale),
    dayNotes: () => ({ state: 'disabled', notes: [] })
  })
  let handler: ((payload: unknown) => Promise<unknown>) | undefined
  const register = (_p: string, method: string, run: (payload: unknown) => Promise<unknown>) => {
    if (method === marketCalendarPublicPolicy.methods.query) handler = run
  }
  registerMacroEconomicCalendarIpc(
    register as never, {} as never, {} as never, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    { queryMonth: (payload: unknown) => reader.queryMonth(payload as never) }
  )
  return handler!
}

describe.skipIf(!available)('月格：翻完整个月每一页都合法', () => {
  afterAll(() => database?.close())

  it.each(['2026-11', '2026-12'])('walks every page of %s and validates each one', async (month) => {
    const run = queryHandler()
    let payload: Record<string, unknown> = { month, locale: 'zh', asOf: new Date().toISOString() }
    let pages = 0
    let events = 0
    for (;;) {
      const page = await run(payload) as { state: string; events?: readonly unknown[]; nextCursor?: string }
      pages += 1
      // 每一页都要能读、且过出口校验：第 6 页那种带 hierarchy 的行就是在这里被抓住的。
      expect({ page: pages, state: page.state }).toEqual({ page: pages, state: 'available' })
      expect(isMarketCalendarPage(page, payload as never)).toBe(true)
      events += page.events?.length ?? 0
      if (page.nextCursor === undefined) break
      payload = { ...payload, cursor: page.nextCursor }
      expect(pages).toBeLessThan(40)
    }
    console.log(`[all-pages] ${month} pages=${pages} events=${events}`)
    expect(pages).toBeGreaterThan(1)
  })
})
