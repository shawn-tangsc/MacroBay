// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { calendarValueKey, resolveCalendarManualValues } from '../../../service/intelligence/macro-calendar/macroCalendarManualValues'
import { productText } from '../../shared/i18n/productText'
import { CalendarDayDetailLayers } from './CalendarDayDetailLayers'

/**
 * 指标抽屉里那本迷你日历的详情：**与日历页那面是同一个能力**（用户 2026-11-28：两处都开）。
 *
 * 判据不只是「铅笔出现了」——真正值得钉的是**跨入口一致**：在一个入口存下的数，从另一个入口
 * 打开同一条事件时要能读到（两端共用一个 valueKey，值由同一条覆盖给出）。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>

function marketEvent(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '00000000-0000-4000-8000-0000000000c1', title: '美国 核心 CPI 年率', countryCode: 'US',
    eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-10-15T12:30:00.000Z',
    consensus: null, providerPrevious: { displayValue: '3.0%' }, providerActual: { displayValue: '3.1%' },
    source: 'Narwhal', sourceObservedAt: '2026-10-15T13:00:00.000Z', coverage: 'observed-unverified',
    eventNameKey: 'CORE_CPI', periodKey: '2026-M09', ...overrides
  }
}

/** 一个最小覆盖存储：两个入口读的都是它，所以能证明「同一事件任何入口改完都一致」。 */
function sharedOverrides() {
  const rows = new Map<string, { actual?: { displayValue: string }; consensus?: { displayValue: string }; updatedAt: string }>()
  const client = {
    setManualValue: vi.fn(async (input: { countryCode: string; metricKey: string; periodKey: string; actual?: string; consensus?: string }) => {
      const key = calendarValueKey(input)
      if (key === undefined) return { state: 'rejected' as const }
      rows.set(key, {
        ...(input.consensus === undefined || input.consensus === '' ? {} : { consensus: { displayValue: input.consensus } }),
        ...(input.actual === undefined || input.actual === '' ? {} : { actual: { displayValue: input.actual } }),
        updatedAt: '2026-11-28T04:10:00.000Z'
      })
      return { state: 'saved' as const }
    }),
    clearManualValue: vi.fn(async (input: { countryCode: string; metricKey: string; periodKey: string }) => {
      rows.delete(calendarValueKey(input) ?? '')
      return { state: 'cleared' as const }
    })
  }
  /** 另一个入口读到的那份：生效值由同一处解析函数给出，键是值身份三段组。 */
  const readThrough = (event: MarketCalendarEvent): MarketCalendarEvent => {
    const override = rows.get(calendarValueKey({ countryCode: event.countryCode ?? '', metricKey: event.eventNameKey ?? '', periodKey: event.periodKey ?? '' }) ?? '')
    if (override === undefined) return event
    const resolved = resolveCalendarManualValues({ actual: event.providerActual, consensus: event.consensus, override, asOf: '2026-11-28T06:00:00.000Z' })
    return { ...event, providerActual: resolved.actual ?? event.providerActual, consensus: resolved.consensus, ...(resolved.valueSources === undefined ? {} : { valueSources: resolved.valueSources }) }
  }
  return { client, rows, readThrough }
}

async function mount(node: React.ReactElement) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(scoped(node)))
  return { host, root }
}

const row = (key: string) => document.body.querySelector<HTMLElement>(`[data-market-value='${key}']`)!

it('draws the same pencil in the mini calendar\'s detail, and saves through the same identity', async () => {
  const store = sharedOverrides()
  const event = marketEvent()
  await mount(<CalendarDayDetailLayers event={event} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} />)

  // 与日历页那面同形：两行各一颗铅笔，前值没有。
  expect(row('consensus').querySelectorAll('button')).toHaveLength(1)
  expect(row('providerActual').querySelectorAll('button')).toHaveLength(1)
  expect(row('providerPrevious').querySelectorAll('button')).toHaveLength(0)

  await act(async () => { (row('providerActual').querySelector('button') as HTMLButtonElement).click() })
  const input = row('providerActual').querySelector('input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '3.5')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

  expect(store.client.setManualValue).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5' }))
  expect(row('providerActual').textContent).toContain('3.5')
  expect(row('providerActual').textContent).toContain(text.details.valueEdit.manual)
})

it('shows the value saved here when the same event is opened from the calendar page', async () => {
  const store = sharedOverrides()
  const event = marketEvent()
  await mount(<CalendarDayDetailLayers event={event} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} />)
  await act(async () => { (row('providerActual').querySelector('button') as HTMLButtonElement).click() })
  const input = row('providerActual').querySelector('input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '3.5')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

  // 「关掉、从日历页打开同一条」：日历页那一面读到的是同一份覆盖解析后的视图。
  const fromCalendarPage = store.readThrough(event)
  expect(fromCalendarPage.providerActual?.displayValue).toBe('3.5')
  expect(fromCalendarPage.valueSources?.actual).toBe('manual')
})

it('offers no pencil when the row has no value identity, in this surface too', async () => {
  const store = sharedOverrides()
  await mount(<CalendarDayDetailLayers event={marketEvent({ eventNameKey: undefined, periodKey: undefined })}
    sources={[]} text={text} onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} />)

  expect(row('providerActual').querySelectorAll('button')).toHaveLength(0)
})

it('tells the host to re-read after a save, and renders the refreshed event it gets back', async () => {
  const store = sharedOverrides()
  const changed = vi.fn()
  const event = marketEvent()
  const view = await mount(<CalendarDayDetailLayers event={event} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} onValueChanged={changed} />)

  await act(async () => { (row('providerActual').querySelector('button') as HTMLButtonElement).click() })
  const input = row('providerActual').querySelector('input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '3.5')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(changed).toHaveBeenCalledOnce()

  // 宿主按新时刻重读回来（这一层只负责把它画对）：同一实例换成刷新后的那一条。
  await act(async () => view.root.render(scoped(<CalendarDayDetailLayers event={store.readThrough(event)} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} onValueChanged={changed} />)))
  expect(row('providerActual').textContent).toContain('3.5')
  expect(row('providerActual').textContent).toContain(text.details.valueEdit.manual)
})

it('drops the manual value when the refreshed event comes back without one', async () => {
  const store = sharedOverrides()
  const event = marketEvent({ providerActual: { displayValue: '3.5' }, valueSources: { actual: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' } })
  const view = await mount(<CalendarDayDetailLayers event={event} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} />)
  expect(row('providerActual').textContent).toContain(text.details.valueEdit.manual)

  // 清除人工值之后服务端回的是源值：这一层必须跟着落地，不能停在旧的人工值上。
  await act(async () => view.root.render(scoped(<CalendarDayDetailLayers event={marketEvent()} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    valueClient={store.client as never} />)))
  expect(row('providerActual').textContent).toContain('3.1%')
  expect(row('providerActual').textContent).not.toContain(text.details.valueEdit.manual)
})

/**
 * **读者点的正是这一层**（用户 2026-12-10「这个发布时间要支持修改」）：情报页月历下方那一天里
 * 点「议息会议」，打开的是 `CalendarDayDetailLayers` 这条详情，不是看板那条入口。
 *
 * 日期型会期行在官方读口里没有行，这一块正文以前只有一行静态时刻——没有铅笔、也没有一句
 * 「官方未公布具体时间」，日期型那个补出来的 00:00Z 还会被印成钟点。
 * 红证：把 `releaseTimeClient` 那行接线去掉 → 本用例红（`[data-release-time-row]` 为 null）。
 */
it('日期型的会期行在这里也能改发布时刻：存的是这条事件自己的键，存完让宿主重读这一天', async () => {
  const setReleaseTime = vi.fn(async () => ({ state: 'saved' as const,
    scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10' }))
  const clearReleaseTime = vi.fn(async () => ({ state: 'cleared' as const }))
  const changed = vi.fn()
  // 源只给了会期那一天：标准表里补出来的 00:00Z 不是发布时刻。
  const session = marketEvent({ eventKey: '00000000-0000-4000-8000-0000000000c9', title: '议息会议',
    eventType: 'central-bank-activity', eventNameKey: 'US.FOMC.2026-12-09', scheduledAt: '2026-12-09T00:00:00.000Z',
    timePrecision: 'date', consensus: null, providerPrevious: null, providerActual: null })
  await mount(<CalendarDayDetailLayers event={session} sources={[]} text={text}
    onCloseEvent={vi.fn()} onCloseTier={vi.fn()} returnFocusToTier={() => null}
    releaseTimeClient={{ setReleaseTime, clearReleaseTime } as never} onValueChanged={changed} />)

  const timeRow = document.body.querySelector<HTMLElement>('[data-release-time-row]')!
  expect(timeRow.getAttribute('data-release-time-row')).toBe('date-only')
  expect(timeRow.textContent).toContain('2026-12-09')
  expect(timeRow.textContent).toContain(text.details.scheduledDateOnly)
  expect(timeRow.textContent).not.toContain('00:00')

  const pencil = timeRow.querySelector<HTMLButtonElement>(`button[aria-label="${text.details.editTime.label}"]`)!
  expect(pencil).not.toBeNull()
  await act(async () => { pencil.click() })
  const input = document.body.querySelector<HTMLInputElement>('.mi-economic-calendar__release-time-picker input')!
  // **不预填**那个补出来的时刻：日期型从空开始，读者自己给一个。
  expect(input.value).toBe('')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '2026-12-10 03:00')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  const save = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${text.details.editTime.save}"]`)!
  await act(async () => { save.click() })

  // 写入口与读入口同一个键：就是这条事件自己的 `eventKey`（月读那边按行派生的也是它）。
  expect(setReleaseTime).toHaveBeenCalledWith({ eventKey: session.eventKey,
    scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10' })
  expect(changed).toHaveBeenCalled()
})
