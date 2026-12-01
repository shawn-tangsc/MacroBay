// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'
import { readMonthOnce, resetMonthReadOnce } from './monthReadOnce'
import { useCalendarCardData, type CalendarCardDataState } from './useCalendarCardData'
import { useCalendarMonthReleases, type CalendarMonthReleases } from './useCalendarMonthReleases'

/**
 * 同一个月的读**只发一次**（Chief 2026-11-26）：卡片与抽屉要的是同一份月页。
 *
 * 两条判据分开：
 * 1. 模块这一层：同 key 只发一次、拿到的是同一个对象；不同月 / 落地之后照旧真读。
 * 2. 接线这一层：两个钩子挂在一起时，被读到的月份**没有重复**，且两边拿到的
 *    `optionsExpiry` / `dayNotes` 是**同一批对象**——不是各读一份再看起来一样。
 */
const asOf = '2026-10-14T12:00:00.000Z'
const month = '2026-10'
const key = { month, locale: 'zh' as const, asOf }

const dayNotes = [{ day: '2026-10-14', closed: { exchange: 'XNYS', dayType: 'full' } }]
const optionsExpiry = [{
  day: '2026-10-30', state: 'available', snapshotAt: '2026-10-13T00:00:00.000Z',
  btc: { notionalUsd: 800_000_000 }, eth: { notionalUsd: 400_000_000 }, totalNotionalUsd: 1_200_000_000
}]
/** 契约要求的三个来源位，一页都得有；否则客户端把这一页判成 invalid。 */
const sources = [
  { eventType: 'economic-indicator', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' },
  { eventType: 'financial-event', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' },
  { eventType: 'central-bank-activity', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' }
]
/** 只有当月那一页带标记与规模：别的月带上就是越界，客户端会整页判 invalid。 */
const pageFor = (queried: string): Record<string, unknown> => ({
  state: 'available', month: queried, locale: 'zh', asOf, events: [], sources,
  ...(queried === month ? { dayNotesState: 'available', dayNotes, optionsExpiry } : {})
})

beforeEach(() => { resetMonthReadOnce() })

it('sends one read for one month and hands both callers the same page', async () => {
  let calls = 0
  const client = { queryMonth: async (): Promise<never> => { calls += 1; return pageFor(month) as never } }
  const [first, second] = await Promise.all([readMonthOnce(client, key), readMonthOnce(client, key)])
  expect(calls).toBe(1)
  expect(first).toBe(second)
})

it('does not merge two different months, and reads again once the first settled', async () => {
  let calls = 0
  const client = { queryMonth: async (input: unknown): Promise<never> => {
    calls += 1
    return pageFor((input as { month: string }).month) as never
  } }
  await readMonthOnce(client, key)
  await readMonthOnce(client, { ...key, month: '2026-11' })
  expect(calls, '不同月各读一次').toBe(2)
  // 只在途去重：落地之后同一个 key 再要，照旧真读（否则刚更新的数会僵在这里）。
  await readMonthOnce(client, key)
  expect(calls, '落地后再读要重新打').toBe(3)
})

it('lets a failed read be retried instead of pinning the failure', async () => {
  let calls = 0
  const client = { queryMonth: async (): Promise<never> => {
    calls += 1
    if (calls === 1) throw new Error('boom')
    return pageFor(month) as never
  } }
  await expect(readMonthOnce(client, key)).rejects.toThrow('boom')
  await expect(readMonthOnce(client, key)).resolves.not.toBeNull()
  expect(calls, '失败也把在途那条放掉').toBe(2)
})

let root: ReturnType<typeof createRoot> | undefined
let latestCard: CalendarCardDataState | undefined
let latestReleases: CalendarMonthReleases | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  latestCard = undefined
  latestReleases = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  resetMonthReadOnce()
})

it('reads each month once across the card and the drawer, and they share the objects', async () => {
  const invoke = vi.fn(async (_product: string, method: string, input: unknown) => {
    if (method === 'intelligence.macro.marketCalendar.queryMonth') {
      return pageFor((input as { month: string }).month)
    }
    if (method === 'intelligence.macro.economicCalendar.queryMonth') {
      return { state: 'available', asOf, events: [] }
    }
    if (method === 'intelligenceSources.getPanelView') {
      return { providers: [{ sources: [{ sourceId: 'macro-calendar-bls', enabled: true }] }] }
    }
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  })
  vi.stubGlobal('platform', { products: { invoke } })

  function Probe(): null {
    latestCard = useCalendarCardData({ asOf, locale: 'zh' })
    latestReleases = useCalendarMonthReleases({
      enabled: true, month, asOf, locale: 'zh',
      // 与宿主（`index.tsx`）同一个读口：同月只发一次。
      readCalendarMonth: (queried, snapshot) => readMonthOnce(marketCalendarClient, { month: queried, locale: 'zh', asOf: snapshot })
    })
    return null
  }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<Probe />))
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })

  const queried = invoke.mock.calls
    .filter(([, method]) => method === 'intelligence.macro.marketCalendar.queryMonth')
    .map(([, , input]) => (input as { month: string }).month)
  expect(queried, '当月被卡片与抽屉各要一次').toContain(month)
  expect(new Set(queried).size, `同月只发一次：${queried.join(',')}`).toBe(queried.length)

  // 同一批对象：不是各读一份再「看起来一样」。
  expect(latestCard?.calendarExtras.optionsExpiry).toBe(latestReleases?.optionsExpiry)
  expect(latestCard?.calendarExtras.dayNotes).toBe(latestReleases?.dayNotes)
})
