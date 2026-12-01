// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import type { MarketCalendarMonthRead } from './readMarketCalendarMonth'
import { useCalendarDrawerPosition, type CalendarDrawerPosition } from './useCalendarDrawerPosition'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
})

const cpi = (actual: string): MarketCalendarEvent => ({
  eventKey: 'US.CPI.RELEASE.2026-M11', title: 'CPI 年率', countryCode: 'US',
  eventType: 'economic-indicator', importance: 'high', eventNameKey: 'CORE_CPI', periodKey: '2026-M11',
  scheduledAt: '2026-11-13T12:30:00.000Z', consensus: null, providerPrevious: null,
  providerActual: { displayValue: actual }, source: 'Narwhal',
  sourceObservedAt: '2026-11-13T12:31:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

function Probe({ onPosition, read, asOf = '2026-11-13T10:00:00.000Z',
  today = '2026-11-13', timeZone = 'Asia/Shanghai' }: Readonly<{
  onPosition: (position: CalendarDrawerPosition) => void
  read: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /** 宿主的快照时刻：真实宿主是「打开抽屉那一刻」，用例里让它往前走。 */
  asOf?: string
  today?: string
  timeZone?: string
}>): null {
  onPosition(useCalendarDrawerPosition({
    open: true, today, timeZone,
    asOf, locale: 'zh-CN', readCalendarMonth: read
  }))
  return null
}

/**
 * **已经开着的详情要换成重读回来的那一条**（Chief 2026-11-28 第 ④ 条）。
 *
 * `detailEvent` 是打开那一刻存下的对象；月页重读之后它还是旧的。读者清除人工值回来时，源值正是
 * 靠这次重读带回来的——不写回这一条，行上停在「未提供」，看起来像源里本来就没有数。
 */
describe('a re-read replaces the event the detail is already showing', () => {
  it('hands the fresh row to the open detail instead of leaving the old object', async () => {
    let position: CalendarDrawerPosition | undefined
    let reads = 0
    const read = async (): Promise<MarketCalendarMonthRead> => {
      reads += 1
      return { events: [cpi(reads === 1 ? '2.5' : '2.9')], sources: [] }
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(Probe, { onPosition: (next) => { position = next }, read })) })
    await act(async () => { position!.selectEvent(position!.dayEvents[0]) })
    expect(position!.detailEvent?.providerActual?.displayValue).toBe('2.5')

    await act(async () => { position!.refreshMonth() })

    expect(reads).toBe(2)
    expect(position!.detailEvent?.providerActual?.displayValue).toBe('2.9')
  })
})

/**
 * **重读的时刻只许往前走**（界面设计 2026-11-28 签字时留的隐患）。
 *
 * 存完人工值那一刻会记下一个「新的快照时刻」；如果它**永久覆盖**宿主的 `asOf`，宿主哪天换成每次渲染
 * 往前走的时钟，这一层就把它钉在「存值那一刻」——工具栏刷新拿回的是旧快照，读者以为刷新不管用。
 * 取两者较新的那一个：宿主往前走，重读就跟着往前走。
 */
describe('the re-read instant only moves forward', () => {
  it('follows the host clock forward instead of staying pinned to the instant a value was saved', async () => {
    const reads: string[] = []
    const read = async (_month: string, asOf: string): Promise<MarketCalendarMonthRead> => {
      reads.push(asOf)
      return { events: [cpi('2.5')], sources: [] }
    }
    let position: CalendarDrawerPosition | undefined
    const onPosition = (next: CalendarDrawerPosition): void => { position = next }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root!.render(createElement(Probe, { onPosition, read })) })
    expect(reads).toEqual(['2026-11-13T10:00:00.000Z'])

    // 存完值：按当前时刻重读一次（这就是那个「新的快照时刻」）。
    await act(async () => { position!.refreshMonth() })
    const saved = reads[reads.length - 1]!
    expect(saved).not.toBe('2026-11-13T10:00:00.000Z')

    // 宿主时钟往前走（比存值那一刻更新）：重读必须跟着用新的，不是钉在 `saved`。
    const hostAhead = new Date(Date.parse(saved) + 60_000).toISOString()
    await act(async () => { root!.render(createElement(Probe, { onPosition, read, asOf: hostAhead })) })
    expect(reads[reads.length - 1]).toBe(hostAhead)
  })
})

/**
 * **日期型事件按它自己的日历日归列**（Chief 2026-12-01 定）：四巫日这类 `time_precision='date'`
 * 的行表示「那一天发生的事」，不随时区换算。美东把 12-18 00:00Z 读成 12-17 19:00，
 * 若当日列表仍按时区换算，读者在格子里看到 12-18、点进去却是空的一天。
 */
describe('日期型事件在当日列表里也按自己的日历日归列', () => {
  const quadWitching: MarketCalendarEvent = {
    eventKey: 'evt.quad-witching:2026-12-18', title: '四巫日', countryCode: 'GLB', eventNameKey: 'evt.quad-witching',
    eventType: 'financial-event', scheduledAt: '2026-12-18T00:00:00.000Z', timePrecision: 'date',
    consensus: null, providerPrevious: null, providerActual: null, source: 'macro-structure-rule',
    sourceObservedAt: '2026-12-01T00:00:00.000Z', coverage: 'observed-unverified'
  } as MarketCalendarEvent

  it('美东：默认停在 12-18，12-17 那天是空的', async () => {
    let position: CalendarDrawerPosition | undefined
    const read = async (): Promise<MarketCalendarMonthRead> => ({ events: [quadWitching], sources: [] })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(Probe, {
        onPosition: (next) => { position = next },
        read,
        today: '2026-12-01',
        timeZone: 'America/New_York',
        asOf: '2026-12-01T00:00:00.000Z'
      }))
    })
    expect(position!.selectedDay).toBe('2026-12-18')
    expect(position!.dayEvents.map((event) => event.eventKey)).toEqual([quadWitching.eventKey])
    await act(async () => { position!.selectDay('2026-12-17') })
    expect(position!.dayEvents).toEqual([])
  })
})
