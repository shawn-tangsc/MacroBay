// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { marketCalendarClient } from '@capabilities/event-watch/ui'
import { readMonthOnce, resetMonthReadOnce } from '@capabilities/event-watch/ui'
import { useCalendarCardData, type CalendarCardDataState } from '@capabilities/event-watch/ui'
import { calendarCardDataRuntime } from '../../features/macro/economic-calendar/calendarTestWrappers'
import { useCalendarMonthReleases, type CalendarMonthReleases } from '@capabilities/event-watch/ui'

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
    latestCard = useCalendarCardData({ asOf, locale: 'zh', runtime: calendarCardDataRuntime })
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

/**
 * **失败不许被渲染循环带着反复重发**（Chief 2026-12-10，止血流）。
 *
 * 2026-12-09 18:52 那次：主进程 8 分钟记了 6117 条月读回落（≈12 次/秒），渲染层同时喷
 * 「Maximum update depth exceeded」235 条——读失败被渲染带着一发接一发，谁也没刹车。
 * 在途去重挡不住它：上一发已经落地，下一发是新一次调用。
 *
 * 判据：同 key 的失败在窗口内**一条 IPC 都不发**；窗口过了才允许自动再试一次；
 * 读者按下的重试（`retry: true`）不受窗口限制。
 */
it('同一个月刚失败：窗口内不再发 IPC，窗口过了才自动再试，读者重试立刻放行', async () => {
  let calls = 0
  const client = {
    queryMonth: async (): Promise<never> => {
      calls += 1
      return { state: 'unavailable', failureCode: 'query-unavailable' } as never
    }
  }
  let clock = 1_000_000
  const now = (): number => clock
  expect(await readMonthOnce(client, key, { now })).toBeNull()
  expect(calls).toBe(1)

  // 渲染再带上 10 次：一次都不许再打 IPC（这就是那 6117 条）。
  for (let index = 0; index < 10; index += 1) expect(await readMonthOnce(client, key, { now })).toBeNull()
  expect(calls).toBe(1)

  // 窗口内读者按重试：立刻真读。
  clock += 1_000
  expect(await readMonthOnce(client, key, { now, retry: true })).toBeNull()
  expect(calls).toBe(2)

  // 过了 5 秒：允许自动再试一次（失败就再记一次）。
  clock += 5_000
  expect(await readMonthOnce(client, key, { now })).toBeNull()
  expect(calls).toBe(3)

  // 成功之后这条失败记录要清掉：下一次读照常真读。
  const ok = { ...pageFor(month) }
  const healthy = { queryMonth: async (): Promise<never> => { calls += 1; return ok as never } }
  clock += 5_000
  expect(await readMonthOnce(healthy, key, { now })).toMatchObject({ events: [] })
  expect(calls).toBe(4)
})

it('读者按下重试：钩子把 retry 意图交给读口（后台重读不带它）', async () => {
  const seen: (boolean | undefined)[] = []
  let latest: CalendarMonthReleases | undefined
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Probe(): null {
    latest = useCalendarMonthReleases({
      enabled: true, month, asOf, locale: 'zh',
      readCalendarMonth: async (_queried, _snapshot, options) => { seen.push(options?.retry); return null }
    })
    return null
  }
  try {
    await act(async () => root.render(<Probe />))
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(seen[0], '首次读不是「读者的重试」').toBeUndefined()
    await act(async () => { latest!.reload() })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(seen.at(-1), '重试必须带 retry: true，否则会被失败窗口挡成「按了没反应」').toBe(true)
  } finally { await act(async () => root.unmount()) }
})

/**
 * **同一份月读失败不许被渲染带着反复重发**（Chief 2026-12-10 判据）：同一个
 * `(month, locale, asOf)` 连续触发 50 次失败读 → 真正走 IPC 的次数 = 1。
 *
 * 真机那次是 12 次/秒、8 分钟 6117 条。这里把节奏放大到 50 次，一次都不许多发。
 * 红证：把 5 秒地板去掉 → 次数回到 50。
 */
it('同 key 连续 50 次失败读：真正走 IPC 的只有 1 次', async () => {
  let calls = 0
  const client = {
    queryMonth: async (): Promise<never> => {
      calls += 1
      return { state: 'unavailable', failureCode: 'query-unavailable' } as never
    }
  }
  const clock = 5_000_000
  const now = (): number => clock
  const results = await Promise.all(Array.from({ length: 50 }, () => readMonthOnce(client, key, { now })))
  // 并发 50 次：同一个在途 promise；真正发出去的 IPC 只有一次。
  expect(results.every((result) => result === null)).toBe(true)
  expect(calls, '50 次触发只发 1 条 IPC').toBe(1)

  // 再按顺序补 50 次（模拟渲染一帧一次地重发）：在途已落地，全被失败窗口挡住。
  for (let index = 0; index < 50; index += 1) await readMonthOnce(client, key, { now })
  expect(calls).toBe(1)
})
