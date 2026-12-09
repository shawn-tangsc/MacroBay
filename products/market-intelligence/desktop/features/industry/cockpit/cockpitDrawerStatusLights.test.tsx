// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import { cockpitExtrasUnavailable } from '../../../shared/ipc/intelligenceCockpitExtrasClient'
import { CockpitDrawer } from './CockpitDrawer'
import { CockpitDrawerSections } from './CockpitDrawerSections'
import type { CockpitExtraProps } from './cockpitExtraData'
import { cockpitCombineTones, cockpitDrawerTones, cockpitToneOf, cockpitWorstTone } from './cockpitSectionTone'

/**
 * 抽屉里的状态灯（用户 2026-12-10）：
 * - 每个段标题后面一颗，表示**这一段自己的数据联通情况**；
 * - 页头标题后面一颗，表示**整个抽屉**的综合情况（取九段最差）。
 *
 * 判据只在数据 state 上算（`cockpitSectionTone`），渲染层不猜；颜色只是第二信号，
 * 读屏靠共享件的 `aria-label` 状态词。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit
const AS_OF = '2026-12-09T05:00:00.000Z'

const series = Array.from({ length: 5 }, (_, index) => ({
  observedAt: new Date(Date.parse(AS_OF) - index * 3_600_000).toISOString(),
  notionalUsd: 5.2e9
}))

const positioning: DashboardPositioningViewState = {
  state: 'available', window: '7d', btc: series, eth: series, pointAt: AS_OF,
  hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: AS_OF, ratePercent: 0.0043, paymentDirection: 'long-pays-short' as never }],
  eth: [{ observedAt: AS_OF, ratePercent: 0.0041, paymentDirection: 'long-pays-short' as never }]
}

const extrasAvailable: CockpitExtraProps = {
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ bucketAt: AS_OF, longUsd: 1e6, shortUsd: 2e6 }]
  },
  liquidationOrders: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ createdAt: AS_OF, side: 'long', price: 45_000, qtyBase: 0.1, volUsd: 1e6, cexname: 'Binance' }]
  },
  whale: {
    scope: 'hyperliquid-only',
    bands: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ direction: 'short', priceBandLow: 52_000, positions: 3, sizeBase: 120, positionUsd: 6.2e6, marginUsd: 8e5 }]
    },
    top: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{
        userId: '0xabc', direction: 'short' as const, entryPrice: 50_000, leverage: 10,
        liquidationPrice: 55_000, sizeBase: 10, positionUsd: 1e6
      }]
    }
  }
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mountSections(extras: CockpitExtraProps): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitDrawerSections, {
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
        positioningText: POSITIONING, positioning, funding, extras
      })
    }))
  })
  return host
}

const lightOf = (section: HTMLElement): string | null =>
  section.querySelector<HTMLElement>('.mi-cockpit-drawer__section-head [data-card-status-light]')?.getAttribute('data-card-status-light') ?? null

describe('抽屉段头的状态灯', () => {
  it('九段每段都有一颗灯，读屏名是状态词', async () => {
    const host = await mountSections(extrasAvailable)
    const sections = [...host.querySelectorAll<HTMLElement>('[data-cockpit-section]')]
    expect(sections).toHaveLength(9)
    for (const section of sections) {
      const light = section.querySelector<HTMLElement>('.mi-cockpit-drawer__section-head [data-card-status-light]')
      expect(light, `${section.getAttribute('data-cockpit-section')} 段没有灯`).not.toBeNull()
      expect((light!.getAttribute('aria-label') ?? '').length, '灯没有状态词').toBeGreaterThan(0)
    }
  })

  it('tone 随该段 state 变：可用 → ok，确实没有 → muted，读失败 → bad', async () => {
    const ok = await mountSections(extrasAvailable)
    expect(lightOf(ok.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('ok')

    const empty = await mountSections({ ...extrasAvailable, liquidationOrders: { state: 'empty', asOf: AS_OF } })
    expect(lightOf(empty.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('muted')

    const broken = await mountSections(cockpitExtrasUnavailable)
    expect(lightOf(broken.querySelector<HTMLElement>("[data-cockpit-section='orders']")!)).toBe('bad')
    expect(lightOf(broken.querySelector<HTMLElement>("[data-cockpit-section='liquidations']")!)).toBe('bad')
  })
})

describe('抽屉页头的汇总灯', () => {
  it('页头标题后面有一颗灯（整体联通情况）', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(CockpitDrawer, {
          text: DRAWER, asset: 'btc', onAssetChange: () => undefined,
          window: '7d', onWindowChange: () => undefined, positioningText: POSITIONING,
          onClose: () => undefined
        })
      }))
    })
    const light = host.querySelector<HTMLElement>('[data-cockpit-drawer-header] .mi-cockpit-drawer__title-row [data-card-status-light]')
    expect(light, '页头没有汇总灯').not.toBeNull()
    expect((light!.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0)
  })
})

describe('判据（纯函数）：单份 state → 灯、多份合并、全抽屉取最差', () => {
  it('单份：available→ok，stale→warn，partial→warn，unavailable→bad，empty/idle/缺→muted', () => {
    expect(cockpitToneOf('available')).toBe('ok')
    expect(cockpitToneOf('available', true)).toBe('warn')
    expect(cockpitToneOf('partial')).toBe('warn')
    expect(cockpitToneOf('unavailable')).toBe('bad')
    expect(cockpitToneOf('empty')).toBe('muted')
    expect(cockpitToneOf('idle')).toBe('muted')
    expect(cockpitToneOf(undefined)).toBe('muted')
  })

  it('多份合并：坏优先，ok 与 muted 混着算降级', () => {
    expect(cockpitCombineTones(['ok', 'ok'])).toBe('ok')
    expect(cockpitCombineTones(['ok', 'muted'])).toBe('warn')
    expect(cockpitCombineTones(['ok', 'bad'])).toBe('bad')
    expect(cockpitCombineTones(['muted', 'muted'])).toBe('muted')
  })

  it('全抽屉：任一段 bad → bad；否则 warn；九段全 muted 才 muted；否则 ok', () => {
    expect(cockpitWorstTone(['ok', 'bad', 'muted'])).toBe('bad')
    expect(cockpitWorstTone(['ok', 'warn', 'muted'])).toBe('warn')
    expect(cockpitWorstTone(['muted', 'muted'])).toBe('muted')
    expect(cockpitWorstTone(['ok', 'muted'])).toBe('ok')
  })

  it('九段的来源字段：一段一个 state，不互相串', () => {
    const tones = cockpitDrawerTones({
      positioning: { state: 'available' },
      funding: { state: 'partial' },
      ratio: { state: { state: 'unavailable' } },
      footprint: { state: { state: 'empty' } },
      liquidationRead: { state: { state: 'available' } },
      extras: {
        liquidationBars: { state: 'available' },
        liquidationOrders: { state: 'empty' },
        liquidationHeatmap: { state: 'available' },
        whale: { bands: { state: 'available' }, top: { state: 'empty' } }
      }
    })
    expect(tones.dials).toBe('ok')
    expect(tones.map).toBe('ok')
    expect(tones.heatmap).toBe('ok')
    expect(tones.liquidations).toBe('ok')
    expect(tones.orders).toBe('muted')
    expect(tones.series).toBe('warn')
    expect(tones.ratios).toBe('bad')
    expect(tones.footprint).toBe('muted')
    expect(tones.whales).toBe('warn')
  })
})
