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

function Probe({ onPosition, read }: Readonly<{
  onPosition: (position: CalendarDrawerPosition) => void
  read: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
}>): null {
  onPosition(useCalendarDrawerPosition({
    open: true, today: '2026-11-13', timeZone: 'Asia/Shanghai',
    asOf: '2026-11-13T10:00:00.000Z', locale: 'zh-CN', readCalendarMonth: read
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
