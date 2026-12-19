// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { macroIndicatorDrawerSlots } from './macroIndicatorDrawerSlots'
import { productText } from '../../shared/i18n/productText'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import type { MarketCalendarEvent, MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'

/**
 * **同时只能有一层详情开着**（界面设计 2026-11-26 复核项）。
 *
 * 两层详情（事件详情、期权某一档的详情）都走 `EventDetailLayer` → 同一只平台抽屉位；
 * 宿主两个状态各存一层，不同时清就会两个 `EventDetailLayer` 一起挂在 body 上——后开的盖住前一个，
 * 关掉一层另一层还在，读者点哪个都关不干净。所以：开事件详情清档位、开档位清事件，各一处。
 *
 * 这条用例单独成文件：它只钉互斥这一件事，与抽屉其它用例无关（那个文件已经很长）。
 */
const { MacroIndicatorDrawer } = await import('@capabilities/macro-research/ui')
const policyText = productText['zh-CN'].pages.intelligence.portal.dashboard.policyPath

let root: Root | undefined
let host: HTMLDivElement | undefined
const originalRect = Element.prototype.getBoundingClientRect

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 490 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 192 })
  Element.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, top: 0, left: 0, right: 490, bottom: 192, width: 490, height: 192, toJSON: () => ({})
  }) as DOMRect
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
  for (const key of ['clientWidth', 'clientHeight']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  Element.prototype.getBoundingClientRect = originalRect
})

const expiryEvent = (day: string): MarketCalendarEvent => ({
  eventKey: `evt.options-expiry:${day}`, title: 'BTC/ETH 期权月度到期', countryCode: 'GLB',
  eventType: 'financial-event', importance: 'high', eventNameKey: 'evt.options-expiry',
  scheduledAt: `${day}T08:00:00.000Z`, consensus: null, providerPrevious: null, providerActual: null,
  source: 'deribit-options', sourceFeedId: 'deribit-options', sourceObservedAt: `${day}T00:00:00.000Z`,
  coverage: 'observed-unverified'
} as MarketCalendarEvent)

const expiry: readonly MarketCalendarOptionsExpiry[] = [{
  day: '2026-11-13', state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z', significance: 'important',
  btc: { notionalUsd: 6_600_000_000 }, eth: { notionalUsd: 1_000_000_000 }, totalNotionalUsd: 7_600_000_000,
  series: [
    { period: 'month', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 6_500_000_000,
      btc: { notionalUsd: 5_600_000_000 }, eth: { notionalUsd: 900_000_000 } },
    { period: 'day', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 1_100_000_000,
      btc: { notionalUsd: 1_000_000_000 }, eth: { notionalUsd: 100_000_000 } }
  ]
} as MarketCalendarOptionsExpiry]

async function mount(entries: readonly MarketCalendarOptionsExpiry[] = expiry): Promise<HTMLElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
      <MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" now="2026-11-13T10:00:00.000Z"
        onClose={() => undefined} onRetryPolicy={() => undefined} policyText={policyText}
        readCalendarMonth={async () => ({ events: [expiryEvent('2026-11-13')] as never, sources: [], optionsExpiry: entries })} />
    </ShellTimeZoneProvider></ShellLanguageProvider>)
  })
  return document.body
}

const detailLayers = (view: HTMLElement): number => view.querySelectorAll('[data-calendar-detail-container]').length

describe('the two day-detail layers never open at the same time', () => {
  it('closes the event detail when a tier detail opens, and vice versa', async () => {
    const view = await mount()

    // 先开事件详情（月档那条到期事件行）。
    const eventRow = view.querySelector<HTMLElement>('button[data-market-event]')!
    await act(async () => { eventRow.click() })
    expect(view.querySelector('[data-day-expiry]'), '事件详情要开着').not.toBeNull()
    expect(detailLayers(view)).toBe(1)

    // 再点日档那一行：档位详情开，事件详情必须让位。
    const tierRow = view.querySelector<HTMLElement>('[data-calendar-tier="daily"]')!
    await act(async () => { tierRow.click() })
    expect(view.querySelector('[data-expiry-tier-detail="daily"]'), '档位详情要开着').not.toBeNull()
    expect(view.querySelector('[data-day-expiry]'), '事件详情必须已关闭').toBeNull()
    expect(detailLayers(view), '同一时刻只许一层详情').toBe(1)

    // 反向：再点事件行，档位详情让位。
    await act(async () => { eventRow.click() })
    expect(view.querySelector('[data-day-expiry]')).not.toBeNull()
    expect(view.querySelector('[data-expiry-tier-detail]'), '档位详情必须已关闭').toBeNull()
    expect(detailLayers(view)).toBe(1)
  })
})
/**
 * 缺标的价的那天，**这一档没有数、那天 BTC 却有数**：档位详情里也得有 BTC 的入口。
 * 按「这一档有数」算的话，这一层一条链接都不会出——而当日那一块里明明有。
 */
const missingPriceDay: readonly MarketCalendarOptionsExpiry[] = [{
  day: '2026-11-13', state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z',
  btc: { notionalUsd: 6_500_000_000 },
  series: [
    { period: 'month', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 6_500_000_000,
      btc: { notionalUsd: 6_500_000_000 }, eth: { notionalUsd: 0 } },
    { period: 'week', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'missing-underlying-price' }
  ]
} as MarketCalendarOptionsExpiry]

describe('a tier with no figure still links the currencies that do have one', () => {
  it('links the day-time currency from the missing tier, and draws no second link', async () => {
    const view = await mount(missingPriceDay)
    const tierRow = view.querySelector<HTMLElement>('[data-calendar-tier="weekly"]')!
    await act(async () => { tierRow.click() })
    const detail = view.querySelector('[data-expiry-tier-detail="weekly"]')
    expect(detail, '缺价那一档也要能点开').not.toBeNull()
    const links = [...(detail?.querySelectorAll<HTMLAnchorElement>('[data-expiry-venue-link]') ?? [])]
    // 那天只有 BTC 有数：只给 BTC 一条，不出现 ETH 的入口（点了也看不到数）。
    expect(links.map((link) => link.textContent)).toEqual(['BTC'])
    expect(links[0]?.getAttribute('aria-label')).toContain('BTC')
    expect(links[0]?.getAttribute('aria-label')).toContain('Deribit')
  })
})

/**
 * **存完人工值，再打开同一条详情，显示的是刚存的数**（Chief 2026-11-28 第 ④ 条的另一面）。
 *
 * 这一面的月读由抽屉持有：存完值不重读，`dayEvents` 还是存之前那一份，读者关掉再打开会看到自己
 * 刚写的数消失、行尾的「· 人工」也没有——像是没存上。重读要**按新的快照时刻**发（旧时刻拿回的是
 * 旧的生效值），而且**期间不许把正文换成等待态**：右列整块卸载会闪一下，键盘读者的焦点也跟着从
 * 那颗铅笔上掉回文档开头（与日历页 `1cc63cd12` 同一语义）。
 */
const cpiEvent = (actual: string, manual: boolean): MarketCalendarEvent => ({
  eventKey: 'US.CPI.RELEASE.2026-M11', title: 'CPI 年率', countryCode: 'US',
  eventType: 'economic-indicator', importance: 'high', eventNameKey: 'CORE_CPI', periodKey: '2026-M11',
  scheduledAt: '2026-11-13T12:30:00.000Z', consensus: null,
  providerPrevious: { displayValue: '2.8' }, providerActual: { displayValue: actual },
  source: 'Narwhal', sourceObservedAt: '2026-11-13T12:31:00.000Z', coverage: 'observed-unverified',
  ...(manual ? { valueSources: { actual: 'manual' as const } } : {})
} as MarketCalendarEvent)

describe('a saved manual value is what the detail shows when it opens again', () => {
  it('re-reads the month at a new instant after saving, then reopens on the saved value with 人工', async () => {
    const reads: string[] = []
    let releaseSecond: ((value: { events: readonly MarketCalendarEvent[]; sources: readonly never[] }) => void) | undefined
    const write = vi.spyOn(macroEconomicCalendarClient, 'setManualValue').mockResolvedValue({ state: 'saved' } as never)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    try {
      await act(async () => {
        root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
          <MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" now="2026-11-13T10:00:00.000Z"
            onClose={() => undefined} onRetryPolicy={() => undefined} policyText={policyText}
            readCalendarMonth={async (_month, asOf) => {
              reads.push(asOf)
              // 第一次给源里的数；存过之后那一次**挂着不返回**：重读期间正是要断言「正文还在、焦点还在」。
              if (reads.length === 1) return { events: [cpiEvent('2.5', false)], sources: [] }
              return new Promise((resolve) => { releaseSecond = resolve })
            }} />
        </ShellTimeZoneProvider></ShellLanguageProvider>)
      })
      const view = document.body
      const row = () => view.querySelector<HTMLElement>('[data-market-value="providerActual"]')!

      await act(async () => { view.querySelector<HTMLElement>('button[data-market-event]')!.click() })
      await act(async () => { row().querySelector('button')!.click() })
      const input = row().querySelector('input')!
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        setter.call(input, '2.9')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

      // 写成功 → 按新时刻重读（不是拿原快照再发一次）。
      expect(write).toHaveBeenCalledTimes(1)
      expect(reads.length).toBeGreaterThanOrEqual(2)
      expect(reads[1]).not.toBe(reads[0])
      // 重读期间：右列不许换成等待态（行还在），焦点回到刚才那颗铅笔。
      expect(view.querySelector('button[data-market-event]'), '重读期间右列不许换成等待态').not.toBeNull()
      expect(document.activeElement).toBe(row().querySelector('button'))

      // 服务端那份回来了：关掉详情再打开同一条，显示的是刚存的数与「人工」。
      await act(async () => { releaseSecond?.({ events: [cpiEvent('2.9', true)], sources: [] }) })
      const detailClose = [...document.querySelectorAll<HTMLElement>('button[aria-label="关闭抽屉"]')]
        .find((button) => button.closest('.ant-drawer')?.querySelector('[data-calendar-detail-container]') !== null)
      await act(async () => { detailClose!.click() })
      expect(view.querySelector('[data-calendar-detail-container]')).toBeNull()
      await act(async () => { view.querySelector<HTMLElement>('button[data-market-event]')!.click() })

      const reopened = view.querySelector<HTMLElement>('[data-market-value="providerActual"]')!
      expect(reopened.textContent).toContain('2.9')
      expect(reopened.getAttribute('data-manual')).toBe('true')
      expect(reopened.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.calendar.details.valueEdit.manual)
    } finally {
      write.mockRestore()
    }
  })
})
