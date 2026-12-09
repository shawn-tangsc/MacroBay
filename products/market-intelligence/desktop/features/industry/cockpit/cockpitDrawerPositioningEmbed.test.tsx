// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from './CockpitDrawerSections'

/**
 * 抽屉里搬的是**页面那张持仓卡本身**（用户 2026-12-09：「这个卡片一模一样搬」）。
 *
 * 不再有第二套实现：抽屉渲染 `PositioningPanel`，卡头（观测时间 + 7 天/24 小时切换）、
 * 左列 BTC/ETH 两块摘要、持仓名义额双线、资金费率 8h 柱、x 轴时刻都是页面那一份。
 * 之前我们自绘的双轴图已删除（`CockpitDualAxisChart` 全仓无引用）。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING_TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const at = (hour: number): string => new Date(Date.UTC(2026, 11, 9, hour, 0)).toISOString()
const OI = Array.from({ length: 24 }, (_, index) => ({ observedAt: at(index), notionalUsd: 5.2e9 + index * 1e7 }))
const FUNDING = Array.from({ length: 24 }, (_, index) => ({
  observedAt: at(index),
  ratePercent: index % 2 === 0 ? 0.0011 : -0.0009,
  paymentDirection: 'long-pays-short' as never
}))

/** happy-dom 不带 ResizeObserver：抽屉里的多空比/足迹图都用它量布局，这里只关心灯。 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const RATIO_POINTS = Array.from({ length: 8 }, (_, index) => ({
  observedAt: new Date(Date.parse('2026-12-09T00:00:00.000Z') + index * 3_600_000).toISOString(),
  ratio: 2.4 + index * 0.01
}))
const RATIO = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: at(12), asset: 'btc', barMs: 3_600_000, windowMs: 604_800_000,
      points: { topPositions: RATIO_POINTS, topAccounts: RATIO_POINTS, allAccounts: RATIO_POINTS }
    }
  },
  reload: () => undefined
}
const FOOTPRINT = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: at(12), windowMs: 604_800_000, barMs: 3_600_000, bars: 168,
      bands: {
        btc: [{ lowPrice: 44_000, highPrice: 44_300, buyVolume: 12, sellVolume: 7 }],
        eth: [{ lowPrice: 2_200, highPrice: 2_220, buyVolume: 30, sellVolume: 11 }]
      }
    }
  },
  reload: () => undefined
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

async function mount(extra: Record<string, unknown> = {}): Promise<HTMLElement> {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING_TEXT,
      ...extra
    }) }))
  })
  return host
}

const AVAILABLE = {
  state: 'available', window: '7d', btc: OI, eth: OI, hints: [], hiddenHits: 0,
  signal: { state: 'hidden' },
  changeBtc: { h1Pct: 0.3, h24Pct: 0.5 }, changeEth: { h1Pct: -0.2, h24Pct: 0.3 },
  newestReadingAt: at(12), onReload: () => undefined
}

describe('抽屉里搬的是页面整张持仓卡', () => {
  it('同一个组件：卡头 + 左列两块 + 窗口切换都在', async () => {
    const host = await mount({
      positioning: AVAILABLE,
      funding: { state: 'available', asOf: at(12), btc: FUNDING, eth: FUNDING }
    })
    const section = host.querySelector('[data-cockpit-section="series"]')!
    // 用的是页面那个组件（不是另一套实现）。
    expect(section.querySelector('.mi-positioning-panel'), '用的不是页面那个组件').not.toBeNull()
    // 卡头、两个资产块、窗口切换按钮都在。
    expect(section.querySelectorAll('button').length, '窗口切换没了').toBeGreaterThan(0)
    expect(section.textContent).toContain(POSITIONING_TEXT.pairTitle.replace('{range}', '').slice(0, 2))
  })

  it('数据没到：这一段写「未接」，不画空图', async () => {
    const host = await mount()
    const section = host.querySelector('[data-cockpit-section="series"]')!
    expect(section.textContent).toContain(DRAWER.notConnected)
    expect(section.querySelector('.mi-positioning-panel')).toBeNull()
  })

  it('卡头灯算的是这张卡的四路源：抽屉把多空比与足迹的读数也交给卡，全通就该绿', async () => {
    const host = await mount({
      positioning: AVAILABLE,
      funding: { state: 'available', asOf: at(12), btc: FUNDING, eth: FUNDING },
      ratio: RATIO,
      footprint: FOOTPRINT
    })
    const section = host.querySelector('[data-cockpit-section="series"]')!
    const light = section.querySelector('[data-card-head-light] [data-card-status-light]')
    expect(light, '抽屉里这张卡没有灯').not.toBeNull()
    // 少交一份读数，灯会落到黄：这条用例同时守着「抽屉不许忘了把四路交进来」。
    expect(light!.getAttribute('data-tone')).toBe('ok')
  })
})
