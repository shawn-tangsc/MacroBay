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
      ...(state === undefined ? {} : { positioning: state })
    }) }))
  })
  return host
}

const verdict = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-cockpit-slot="liquidation"] [data-liquidation-note]')

describe('抽屉第 ⑤ 段 · 强平判定一行', () => {
  it('零命中：写「没有命中」，且不写成「读不到」', async () => {
    const host = await mount(positioning({ state: 'hidden' }))
    expect(verdict(host)?.getAttribute('data-liquidation-note')).toBe('noHit')
    expect(verdict(host)?.textContent).toBe(POSITIONING.liquidationNoteNoHit)
    expect(verdict(host)?.textContent).not.toContain(POSITIONING.liquidationNoteUnreadable)
  })

  it('规则读不到：写「暂时读不到」，且不写成「数据不齐」', async () => {
    const host = await mount(positioning({ state: 'unreadable', failureCode: 'query-failed', onReload: () => undefined }))
    expect(verdict(host)?.getAttribute('data-liquidation-note')).toBe('unreadable')
    expect(verdict(host)?.textContent).toBe(POSITIONING.liquidationNoteUnreadable)
    expect(verdict(host)?.textContent).not.toContain(POSITIONING.liquidationNoteInsufficient)
  })

  it('成交量腿不齐：写「这次不下结论」', async () => {
    const host = await mount(positioning({ state: 'insufficient' }))
    expect(verdict(host)?.getAttribute('data-liquidation-note')).toBe('insufficient')
    expect(verdict(host)?.textContent).toBe(POSITIONING.liquidationNoteInsufficient)
  })

  it('命中时不给这句：牌子已经在说这一次命中', async () => {
    const host = await mount(positioning({
      state: 'alert', asset: 'btc', direction: 'long', dropPct: -1.9, volumeMultiple: 3.4, observedAt: at(15)
    }))
    expect(verdict(host)).toBeNull()
  })

  it('整卡不可用时不编一句判定：三句都不出现', async () => {
    const host = await mount({ state: 'unavailable', cause: 'query-failed', onReload: () => undefined })
    expect(verdict(host)).toBeNull()
    const text = host.querySelector('[data-cockpit-slot="liquidation"]')!.textContent
    for (const sentence of [POSITIONING.liquidationNoteNoHit, POSITIONING.liquidationNoteUnreadable, POSITIONING.liquidationNoteInsufficient]) {
      expect(text).not.toContain(sentence)
    }
    expect(text).toContain(DRAWER.notConnected)
  })
})
