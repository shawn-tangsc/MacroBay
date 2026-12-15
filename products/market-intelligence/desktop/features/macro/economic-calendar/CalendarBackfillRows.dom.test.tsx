// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../../shared/i18n/productText'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import type { CalendarBackfillItemState, CalendarBackfillStateResult } from '../../../../contracts/macro/economicCalendarQueryContracts'
import type { CalendarBackfillClient } from '../../../shared/ipc/macroCalendarBackfillClient'
import { MarketCalendarInspector } from './MarketCalendarEvents'

/**
 * **详情三行的查询入口**（用户 2026-12-10；Chief 判据 ②③⑤）。
 *
 * 这一层要钉的是「显示跟着主进程给的判据走」：
 * ① `available:false` 的那一项**没有图标**（不给假入口；判据只在主进程那一处）；
 * ② 三态互斥：排队中只有「排队中」，已补只有「已补 · 域名」，没查到只有「没查到」；
 * ③ 点一下走的是**同一个请求口**（`requestCalendarBackfill`），参数只有身份与这一项——
 *    没有第二条「只给手动用」的路径；
 * ④ 已有盘口值时预期那颗仍在，排队那句写清「并列显示」。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar

function event(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '00000000-0000-4000-8000-0000000000a2', title: '美国 核心 CPI 年率', countryCode: 'US',
    eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-10-15T12:30:00.000Z',
    consensus: null, providerPrevious: { displayValue: '3.0%' }, providerActual: null,
    source: 'Narwhal', sourceObservedAt: '2026-10-15T13:00:00.000Z', coverage: 'observed-unverified',
    eventNameKey: 'US.CORE.CPI.YOY', periodKey: '2026-M09', ...overrides
  }
}

const item = (value: Partial<CalendarBackfillItemState> & { item: CalendarBackfillItemState['item'] }): CalendarBackfillItemState =>
  ({ available: true, state: 'idle', ...value })

function clientOf(state: CalendarBackfillStateResult): CalendarBackfillClient & {
  requestCalendarBackfill: ReturnType<typeof vi.fn>
} {
  return {
    readCalendarBackfillState: vi.fn(async () => state),
    requestCalendarBackfill: vi.fn(async (input) => ({ ...state, enqueued: input.items?.length ?? 0 })),
    requestTodayBackfill: vi.fn(async () => ({ state: 'queued' as const, enqueued: 3 }))
  } as never
}

async function render(input: MarketCalendarEvent, client: CalendarBackfillClient) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<ShellTimeZoneProvider timeZone="UTC">
    <MarketCalendarInspector
      event={input}
      text={text}
      backfillClient={client}
      valueClient={undefined}
      releaseTimeClient={{ setReleaseTime: vi.fn(), clearReleaseTime: vi.fn() } as never}
      onReleaseTimeChanged={() => undefined} />
  </ShellTimeZoneProvider>))
  return { host, root }
}

const triggerOf = (host: HTMLElement, item: string) => host.querySelector<HTMLElement>(`[data-backfill='${item}']`)

it('available:false 的那一项没有图标（不给假入口）', async () => {
  const { host } = await render(event(), clientOf({ state: 'available', items: [
    item({ item: 'release-time', available: false }), item({ item: 'consensus' }), item({ item: 'official-source', available: false })
  ] }))
  expect(triggerOf(host, 'release-time')).toBeNull()
  expect(triggerOf(host, 'official-source')).toBeNull()
  expect(triggerOf(host, 'consensus')).not.toBeNull()
})

it('点一下走同一个请求口，参数只有身份与这一项', async () => {
  const client = clientOf({ state: 'available', items: [item({ item: 'consensus' })] })
  const { host } = await render(event(), client)
  await act(async () => { triggerOf(host, 'consensus')!.querySelector('button')!.click() })
  expect(client.requestCalendarBackfill).toHaveBeenCalledTimes(1)
  expect(client.requestCalendarBackfill.mock.calls[0]![0]).toMatchObject({
    identity: { countryCode: 'US', metricKey: 'US.CORE.CPI.YOY', periodKey: '2026-M09' }, items: ['consensus'] })
})

it('三态互斥：排队中只出现「排队中」，已补只出现「已补 · 域名」，没查到只出现「没查到」', async () => {
  const queued = await render(event(), clientOf({ state: 'available',
    items: [item({ item: 'consensus', state: 'queued', consensusKept: true })] }))
  expect(queued.host.querySelector('[data-backfill="consensus"]')!.textContent).toContain(text.details.backfill.consensusKept)
  expect(queued.host.querySelector('[data-backfill="consensus"]')!.textContent).not.toContain(text.details.backfill.missed)

  const done = await render(event(), clientOf({ state: 'available',
    items: [item({ item: 'consensus', state: 'done', domain: 'www.bls.gov' })] }))
  expect(done.host.querySelector('[data-backfill="consensus"]')!.textContent)
    .toContain(text.details.backfill.done.replace('{domain}', 'www.bls.gov'))
  expect(done.host.querySelector('[data-backfill="consensus"]')!.textContent).not.toContain(text.details.backfill.queued)

  const missed = await render(event(), clientOf({ state: 'available',
    items: [item({ item: 'consensus', state: 'missed' })] }))
  expect(missed.host.querySelector('[data-backfill="consensus"]')!.textContent).toContain(text.details.backfill.missed)
  expect(missed.host.querySelector('[data-backfill="consensus"]')!.textContent).not.toContain(text.details.backfill.queued)
})

it('读不到状态时一行入口都不摆（拿不到判据就不给入口）', async () => {
  const { host } = await render(event(), clientOf({ state: 'unavailable', reasonCode: 'read-failed' }))
  expect(host.querySelectorAll('[data-backfill]')).toHaveLength(0)
})
