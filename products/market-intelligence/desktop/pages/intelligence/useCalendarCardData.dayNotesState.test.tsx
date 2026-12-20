// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { calendarDayStatusSlot } from '@capabilities/event-watch/ui'
import { useCalendarCardData, type CalendarCardDataState } from '@capabilities/event-watch/ui'
import { calendarCardDataRuntime } from '../../features/macro/economic-calendar/calendarTestWrappers'

/**
 * 休市标记那一路的三态**必须真的走到卡片上**（R47 §5.2 契约字段 `dayNotesState`）。
 *
 * 卡片只认这个字段、不自己看源开关：读者在设置里关掉「休市与假日」后，日历会和普通日一模一样，
 * 卡上那唯一一句「休市标记已关闭」全靠这次读把它带上来。这一条钉的是**透传**：
 * 读回来 `disabled` → 卡片拿到 `disabled`；这条写入路径没带字段 → 卡片拿到 `undefined`
 * （缺省不许被补成任何一个默认态，否则要么天天说「已关闭」、要么该说时不说）。
 */
const asOf = '2026-10-14T12:00:00.000Z'
let root: ReturnType<typeof createRoot> | undefined
let latest: CalendarCardDataState | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  latest = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const at = '2026-10-14T01:30:00.000Z'
/** 官方腿的一条合法事件：两路都读到、卡片才会判 `ready`，否则读到的是「这一窗读不完整」。 */
const officialEvent = {
  eventKey: 'US.CPI.BLS', releaseGroupKey: 'US.CPI.BLS', eventFamily: 'consumer-price-index', titleKey: 'cpi',
  countryCode: 'US', importance: 'high', periodKey: '2026-M10', lifecycleState: 'released',
  coverage: 'available', scheduledDate: '2026-10-14', scheduledAt: at, releaseTimeSource: 'official', detectedAt: asOf,
  actual: { displayValue: '3.2%' }, previous: { displayValue: '3.1%' }, consensus: { displayValue: '3.0%' },
  consensusState: 'available', surprise: 'beat', providerIds: ['macro-calendar-bls'], caveats: []
}
/** 市场腿那一页：三个来源位是契约要求的三种事件族，一个都不能少。 */
const marketSources = [
  { eventType: 'economic-indicator', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' },
  { eventType: 'financial-event', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' },
  { eventType: 'central-bank-activity', status: 'success', sourceObservedAt: '2026-10-13T00:00:00.000Z' }
] as const

function stubPlatform(dayNotesState?: 'available' | 'unavailable' | 'disabled', dayNotes?: readonly { day: string; closed?: { exchange: 'XNYS' } }[]): void {
  const invoke = vi.fn(async (_product: string, method: string) => {
    if (method === 'intelligence.macro.economicCalendar.queryMonth') {
      return { state: 'available', asOf, events: [officialEvent] }
    }
    if (method === 'intelligence.macro.marketCalendar.queryMonth') {
      return {
        state: 'available', month: '2026-10', locale: 'zh', asOf, events: [], sources: marketSources,
        ...(dayNotesState === undefined ? {} : { dayNotesState }),
        ...(dayNotes === undefined ? {} : { dayNotes })
      }
    }
    if (method === 'intelligenceSources.getPanelView') {
      return { providers: [{ sources: [{ sourceId: 'macro-calendar-bls', enabled: true }] }] }
    }
    return { state: 'unavailable', failureCode: 'calendar-query-unavailable' }
  })
  vi.stubGlobal('platform', { products: { invoke } })
}

async function mount(dayNotesState?: 'available' | 'unavailable' | 'disabled', dayNotes?: readonly { day: string; closed?: { exchange: 'XNYS' } }[]): Promise<void> {
  stubPlatform(dayNotesState, dayNotes)
  function Probe(): null {
    latest = useCalendarCardData({ asOf, locale: 'zh', runtime: calendarCardDataRuntime })
    return null
  }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<Probe />))
  // 两次读都是 promise 链，等它们落地再读结果。
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

it('carries the read’s own three-state through to the card', async () => {
  await mount('disabled')
  expect(latest?.state).toBe('ready')
  expect(latest?.calendarExtras.dayNotesState).toBe('disabled')
})

it('leaves it undefined when this read did not carry the field', async () => {
  await mount()
  expect(latest?.state).toBe('ready')
  expect(latest?.calendarExtras.dayNotesState).toBeUndefined()
})

it('does not turn "unreadable" into "the reader turned it off"', async () => {
  await mount('unavailable')
  expect(latest?.calendarExtras.dayNotesState).toBe('unavailable')
})

it('carries the per-day notes of the current month, and “today” in the display zone', async () => {
  await mount('available', [{ day: '2026-10-14', closed: { exchange: 'XNYS' } }])
  expect(latest?.calendarExtras.dayNotes).toEqual([{ day: '2026-10-14', closed: { exchange: 'XNYS' } }])
  // `asOf` 是 12:00Z；显示时区由壳决定，这里只钉「它是一条 YYYY-MM-DD」。
  expect(latest?.calendarExtras.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

/**
 * 跨月那一刻（架构师 2026-11-26 阻断）：`today` 按**显示时区**算，而标记以前按 `asOf` 的 UTC 月取。
 * 上海 2026-01-01 04:00（UTC 还是 2025-12-31T20:00）时，`today` 已是 1 月 1 日，标记却来自 12 月
 * 那一份——元旦的休市主句在卡片上直接不出现。
 *
 * 钉两件：① 标记取自**读者所在那个月**（1 月那份，含元旦休市）；② 三态也取自同一份——
 * 12 月那份写着 `disabled`（读者关过源），不许把它安到 1 月这天上。
 */
/** 跨月那一刻的观测时刻：**不许晚于 asOf**（契约会判这一页不可用）。 */
const crossMonthSources = [
  { eventType: 'economic-indicator', status: 'success', sourceObservedAt: '2025-12-30T00:00:00.000Z' },
  { eventType: 'financial-event', status: 'success', sourceObservedAt: '2025-12-30T00:00:00.000Z' },
  { eventType: 'central-bank-activity', status: 'success', sourceObservedAt: '2025-12-30T00:00:00.000Z' }
] as const

function stubCrossMonth(): void {
  const invoke = vi.fn(async (_product: string, method: string, payload?: { month?: string }) => {
    if (method === 'intelligence.macro.economicCalendar.queryMonth') {
      return { state: 'available', asOf: '2025-12-31T20:00:00.000Z', events: [] }
    }
    if (method === 'intelligence.macro.marketCalendar.queryMonth') {
      const month = payload?.month ?? ''
      if (month === '2025-12') {
        // 读者不在这个月：这份带着「源被关掉」，用来证明它不会被借给 1 月。
        return { state: 'available', month, locale: 'zh', asOf: '2025-12-31T20:00:00.000Z', events: [], sources: crossMonthSources, dayNotesState: 'disabled' }
      }
      return {
        state: 'available', month, locale: 'zh', asOf: '2025-12-31T20:00:00.000Z', events: [], sources: crossMonthSources,
        dayNotesState: 'available', dayNotes: [{ day: '2026-01-01', closed: { exchange: 'XNYS', dayType: 'full' } }]
      }
    }
    if (method === 'intelligenceSources.getPanelView') {
      return { providers: [{ sources: [{ sourceId: 'macro-calendar-bls', enabled: true }] }] }
    }
    return { state: 'unavailable', failureCode: 'calendar-query-unavailable' }
  })
  vi.stubGlobal('platform', { products: { invoke } })
}

async function mountCrossMonth(): Promise<void> {
  stubCrossMonth()
  function Probe(): null {
    latest = useCalendarCardData({ asOf: '2025-12-31T20:00:00.000Z', locale: 'zh', runtime: calendarCardDataRuntime })
    return null
  }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<ShellTimeZoneProvider timeZone="Asia/Shanghai"><Probe /></ShellTimeZoneProvider>))
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

it('takes the day notes from the month the reader is in, not from the UTC month', async () => {
  await mountCrossMonth()
  expect(latest?.state).toBe('ready')
  // 「今天」在 1 月（上海），标记就必须是 1 月那份里的元旦休市。
  expect(latest?.calendarExtras.today).toBe('2026-01-01')
  expect(latest?.calendarExtras.dayNotes).toEqual([{ day: '2026-01-01', closed: { exchange: 'XNYS', dayType: 'full' } }])
  // 三态也取自同一份：12 月那份写着 disabled，不许借过来。
  expect(latest?.calendarExtras.dayNotesState).toBe('available')
  // 卡片的日状态槽读的就是这两个字段：切出来必须是「休市」那一档（改之前这里是 none，主句不出现）。
  expect(latest === undefined ? undefined : calendarDayStatusSlot(latest.calendarExtras, latest.calendarExtras.today).kind)
    .toBe('marker')
})
