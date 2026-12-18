// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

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
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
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
  it('同一个组件：左列摘要 + 段头窗口切换都在，卡头整行不在（2026-12-10 改）', async () => {
    const host = await mount({
      positioning: AVAILABLE,
      funding: { state: 'available', asOf: at(12), btc: FUNDING, eth: FUNDING }
    })
    const section = host.querySelector('[data-cockpit-section="series"]')!
    // 用的是页面那个组件（不是另一套实现）。
    expect(section.querySelector('.mi-positioning-panel'), '用的不是页面那个组件').not.toBeNull()
    // 卡头整行不渲染（positioning 线 c005c9bff）：只留段头一行标题。
    expect(section.querySelector('[data-card-head]'), '嵌入卡又渲染卡头了').toBeNull()
    // 左列摘要还在（两块资产）。
    expect(section.querySelector('.mi-positioning-panel__summary'), '左列摘要不见了').not.toBeNull()
    // 窗口切换只剩段头那一份（卡内那份随卡头一起没了）。
    const heads = section.querySelectorAll('.mi-positioning-panel__tabs')
    expect(heads, '窗口切换不是一份').toHaveLength(1)
    expect(heads[0]!.closest('.mi-cockpit-drawer__section-head'), '切换没在段头右侧').not.toBeNull()
  })

  it('数据没到：这一段写「未接」，不画空图', async () => {
    const host = await mount()
    const section = host.querySelector('[data-cockpit-section="series"]')!
    expect(section.textContent).toContain(DRAWER.notConnected)
    expect(section.querySelector('.mi-positioning-panel')).toBeNull()
  })

  /**
   * 这一段的灯（2026-12-10 改）：卡头不渲染了，原来那颗「四路源」灯跟着消失；
   * 抽屉里这一段自己的灯改由段头那颗表示，判据是 positioning + funding
   * （多空比与足迹在抽屉里各自成段、各有各的灯，不再挤到这张卡上）。
   */
  it('段头那颗灯按这一段的两份源算：都读到 → ok；费率读不到 → bad', async () => {
    const ok = await mount({
      positioning: AVAILABLE,
      funding: { state: 'available', asOf: at(12), btc: FUNDING, eth: FUNDING }
    })
    const okLight = ok.querySelector<HTMLElement>('[data-cockpit-section="series"] .mi-cockpit-drawer__section-head [data-card-status-light]')
    expect(okLight, '这一段没有灯').not.toBeNull()
    expect(okLight!.getAttribute('data-card-status-light')).toBe('ok')

    const broken = await mount({
      positioning: AVAILABLE,
      funding: { state: 'unavailable', failureCode: 'query-failed', reload: () => undefined } as never
    })
    expect(broken.querySelector<HTMLElement>('[data-cockpit-section="series"] .mi-cockpit-drawer__section-head [data-card-status-light]')
      ?.getAttribute('data-card-status-light')).toBe('bad')
  })
})
