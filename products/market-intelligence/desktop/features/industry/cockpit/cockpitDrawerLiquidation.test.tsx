// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import { CockpitDrawerSections } from './CockpitDrawerSections'

/**
 * 抽屉第 ⑤ 段：强平判定一行（2026-12-09）。
 *
 * 三种说法互斥、同位置只出现一句，判据与卡面读**同一份投影**（`positioningLiquidationNote`）。
 * 这三条的价值在于：把判据改错一档，这里立刻红——不是「渲染出来了」。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 12 - 1, 8, 8, 0) - minutesAgo * 60_000).toISOString()

/** 一份可用的投影：`signal` 换掉就是另外两种说法。 */
const positioning = (
  signal: Extract<DashboardPositioningViewState, { state: 'available' }>['signal']
): DashboardPositioningViewState => ({
  state: 'available',
  window: '7d',
  btc: [{ observedAt: at(60), notionalUsd: 8.9e9 }],
  eth: [{ observedAt: at(60), notionalUsd: 2.4e9 }],
  hints: [],
  hiddenHits: 0,
  signal,
  onReload: () => undefined
})

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(state?: DashboardPositioningViewState): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING,
      /* 判定行的数是爆仓样本（24 小时窗口）；这里给空样本 → 写「0 次」。 */
      extras: {
        asOf: '2026-12-09T05:45:00.000Z',
        liquidationBars: { state: 'empty', asOf: '2026-12-09T05:45:00.000Z' },
        liquidationOrders: { state: 'available', value: [], asOf: '2026-12-09T05:45:00.000Z', stale: false },
        whale: {
          scope: 'hyperliquid-only',
          bands: { state: 'empty', asOf: '2026-12-09T05:45:00.000Z' },
          top: { state: 'empty', asOf: '2026-12-09T05:45:00.000Z' }
        }
      } as never,
      ...(state === undefined ? {} : { positioning: state })
    }) }))
  })
  return host
}


/** 爆仓样本换成指定状态：判定行的数是它算出来的。 */
async function mountWithOrders(orders: { state: 'unavailable'; asOf: string }): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING,
      extras: {
        asOf: orders.asOf,
        liquidationBars: { state: 'empty', asOf: orders.asOf },
        liquidationOrders: orders,
        whale: {
          scope: 'hyperliquid-only',
          bands: { state: 'empty', asOf: orders.asOf },
          top: { state: 'empty', asOf: orders.asOf }
        }
      } as never
    }) }))
  })
  return host
}

const verdict = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-cockpit-slot="liquidation"] [data-liquidation-verdict], [data-cockpit-slot="liquidation"] [data-cockpit-gap="liquidation-verdict"]')

describe('抽屉第 ⑤ 段 · 强平判定一行', () => {
  /**
   * 判定行只给数与短标签（用户 2026-12-09：「近 24 小时：没有命中」看不懂）。
   * - 未命中：`近 24 小时：0 次`
   * - 一个都读不到：`未接`（不是 0 次——0 表示确实没有）
   */
  it('零命中：写「0 次」，不写成「未接」', async () => {
    const host = await mount(positioning({ state: 'hidden' }))
    expect(verdict(host)?.textContent).toBe(DRAWER.verdictZero)
    expect(verdict(host)?.textContent).not.toContain(DRAWER.notConnected)
  })

  it('爆仓样本读不到：写「未接」，不写成 0 次', async () => {
    const host = await mountWithOrders({ state: 'unavailable', asOf: '2026-12-09T05:45:00.000Z' })
    expect(verdict(host)?.textContent).toBe(DRAWER.notConnected)
    expect(verdict(host)?.textContent).not.toContain(DRAWER.verdictZero)
  })

  it('命中时这一行照常给数（判定行是数据行，不随信号隐藏）', async () => {
    const host = await mount(positioning({
      state: 'alert', asset: 'btc', direction: 'long', dropPct: -1.9, volumeMultiple: 3.4, observedAt: at(15)
    }))
    expect(verdict(host)?.textContent).toBe(DRAWER.verdictZero)
  })

  it('整卡不可用时这一行不编句子，只给读数（0 次）', async () => {
    const host = await mount(positioning({ state: 'unreadable', failureCode: 'query-failed', onReload: () => undefined }))
    const line = verdict(host)?.textContent ?? ''
    expect(line).toBe(DRAWER.verdictZero)
    expect(line).not.toContain(DRAWER.liquidationVerdictUnreadable)
  })
})
