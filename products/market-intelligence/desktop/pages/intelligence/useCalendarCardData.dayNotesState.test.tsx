// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import { useCalendarCardData, type CalendarCardDataState } from './useCalendarCardData'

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
    latest = useCalendarCardData({ asOf, locale: 'zh' })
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
