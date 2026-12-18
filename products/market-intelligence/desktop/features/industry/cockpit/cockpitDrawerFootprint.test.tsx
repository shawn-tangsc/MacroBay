// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { FootprintDensityResult } from '@capabilities/derivatives/ui'
import type { LiquidationMapReferenceResult } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import type { CockpitLiquidationSource } from '@capabilities/derivatives/ui'
import type { DashboardFootprintState } from '@capabilities/derivatives/ui'
import type { DashboardLiquidationState } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 抽屉第 ④ 段：成交密集带（2026-12-09）。
 *
 * 判据只有两条，但都要能反向跑红：
 * - 宿主给了一版数据 → 图里出现足迹（买/卖矩形 + 资产标签），说明抽屉复用的是**同一张图**，不是自绘；
 * - 给 `unavailable` → 写「未接」，且**没有任何 SVG 路径或矩形**——不画空轴、不补 0。
 *
 * 另外钉住「抽屉不发请求」：这一段只吃宿主传进来的 state，本文件不调任何 hook。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const hour = 3_600_000
const band = (lowPrice: number, highPrice: number, buyVolume: number, sellVolume: number) =>
  ({ lowPrice, highPrice, buyVolume, sellVolume })

const footprint: Extract<FootprintDensityResult, { state: 'available' }> = {
  state: 'available',
  asOf: '2026-12-07T10:00:00.000Z',
  windowMs: 7 * 24 * hour,
  barMs: hour,
  bars: 168,
  bands: {
    btc: [
      band(43_800, 44_100, 100, 80),
      band(44_100, 44_400, 2_000, 1_100),
      band(44_400, 44_700, 66_000, 66_361),
      band(44_700, 45_000, 900, 700)
    ],
    eth: [band(1_400, 1_420, 4_000_000, 592_118)]
  }
}

const liquidation: Extract<LiquidationMapReferenceResult, { state: 'available' }> = {
  state: 'available',
  asOf: '2026-12-07T10:00:00.000Z',
  asset: 'btc',
  lastPrice: 44_500,
  rangeLow: 43_000,
  rangeHigh: 46_000,
  notionalUnit: 'usd',
  estimated: true,
  levels: [{ price: 44_100, notionalUsd: 9e7 }, { price: 45_200, notionalUsd: 4e7 }]
}

const footprintOf = (state: DashboardFootprintState): ReturnType<typeof stubFootprint> => stubFootprint(state)
const stubFootprint = (state: DashboardFootprintState) => ({ state, reload: () => undefined })

function liquidationSource(
  state: DashboardLiquidationState,
  enabled: boolean
): CockpitLiquidationSource {
  let on = enabled
  return {
    state,
    reload: () => undefined,
    get enabled() { return on },
    setEnabled: (next: boolean) => { on = next }
  } as CockpitLiquidationSource
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

/** 图只在量到框之后才画：happy-dom 没有排版，这里替浏览器回答那一个尺寸。 */
function measured(width = 900, height = 320): void {
  const isPlot = (node: Element): boolean => node.classList.contains('mi-positioning-footprint__plot')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? width : 0 }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? height : 0 }
  })
}

async function mount(props: Readonly<{
  footprint?: ReturnType<typeof stubFootprint>
  liquidation?: CockpitLiquidationSource
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING,
      ...(props.footprint === undefined ? {} : { footprint: props.footprint }),
      ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation })
    }) }))
  })
  return host
}

const slot = (host: HTMLElement, id: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-cockpit-slot="${id}"]`)!

describe('抽屉第 ④ 段 · 成交密集带', () => {
  it('宿主给一版数据：图里出现足迹与资产标签，且不发第二个请求', async () => {
    measured()
    const host = await mount({ footprint: footprintOf({ state: 'available', result: footprint }) })
    const footprintSlot = slot(host, 'footprint')

    // 复用页面那张图：同一个类名，不是抽屉里自绘的第二份。
    expect(footprintSlot.querySelector('.mi-positioning-footprint')).not.toBeNull()
    expect(footprintSlot.querySelectorAll('.mi-positioning-footprint__buy').length).toBeGreaterThan(0)
    expect(footprintSlot.querySelectorAll('.mi-positioning-footprint__sell').length).toBeGreaterThan(0)
    // 资产标签跟着抽屉那一个资产走。
    expect(footprintSlot.querySelector('.mi-positioning-footprint')!.getAttribute('data-footprint-asset')).toBe('btc')
    // 有数据就不许再写「未接」。
    expect(footprintSlot.textContent).not.toContain(DRAWER.notConnected)
  })

  it('宿主给 unavailable：写「未接」，且不画空轴、不补 0', async () => {
    measured()
    const host = await mount({ footprint: footprintOf({ state: 'unavailable' }) })
    const footprintSlot = slot(host, 'footprint')

    expect(footprintSlot.textContent).toContain(DRAWER.notConnected)
    // 一条路径、一根矩形都不许有：空轴会被读成「这一带没有成交」。
    expect(footprintSlot.querySelectorAll('svg')).toHaveLength(0)
    expect(footprintSlot.querySelectorAll('rect')).toHaveLength(0)
    expect(footprintSlot.textContent).not.toContain('0 BTC')
  })

  it('清算层默认关、开关关着时一条带都不叠', async () => {
    measured()
    const host = await mount({
      footprint: footprintOf({ state: 'available', result: footprint }),
      liquidation: liquidationSource({ state: 'available', result: liquidation }, false)
    })
    const footprintSlot = slot(host, 'footprint')
    expect(footprintSlot.querySelectorAll('[data-liquidation-band]')).toHaveLength(0)
    // 开关本身在：读者点得动，且默认是关的（antd 的 Switch 是 role="switch" 的按钮）。
    const toggle = host.querySelector<HTMLElement>('[data-cockpit-section="footprint"] [role="switch"]')
    expect(toggle, '清算层开关不存在').not.toBeNull()
    expect(toggle!.getAttribute('aria-checked')).toBe('false')
    expect(toggle!.getAttribute('aria-label')).toBe(POSITIONING.liquidationToggle)
  })

  it('开关打开且这一层读到了：叠上清算带；读不到就写「未接」', async () => {
    measured()
    const withBands = await mount({
      footprint: footprintOf({ state: 'available', result: footprint }),
      liquidation: liquidationSource({ state: 'available', result: liquidation }, true)
    })
    expect(slot(withBands, 'footprint').querySelectorAll('[data-liquidation-band]').length).toBeGreaterThan(0)

    const missing = await mount({
      footprint: footprintOf({ state: 'available', result: footprint }),
      liquidation: liquidationSource({ state: 'unavailable' }, true)
    })
    const missingSlot = slot(missing, 'footprint')
    expect(missingSlot.querySelectorAll('[data-liquidation-band]')).toHaveLength(0)
    expect(missingSlot.querySelector('[data-cockpit-gap="liquidation"]')?.textContent).toBe(DRAWER.notConnected)
  })
})
