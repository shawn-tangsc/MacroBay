// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot } from './CockpitCardSlot'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { DashboardRatioState } from '../../../pages/intelligence/useDashboardRatio'
import type { DashboardLiquidationState } from '../../../pages/intelligence/useDashboardLiquidationOverlay'

/**
 * 卡头警告灯的四档（用户 2026-12-09 定，ui-rules §5）：
 * **红 = 这张卡的源全都调不通；黄 = 部分不通/部分未接/旧数据；绿 = 全通且新；灰 = 全部未接。**
 *
 * 判据走**真实挂载路径**（宿主 → `CockpitCardSlot` → `CockpitCard`），不是单独调纯函数：
 * 过去这里写成「持仓读失败就红」，于是费率/多空比/清算三路一起坏也不红、只有持仓坏却红。
 * 四条用例钉死「三路失败一路通 → 黄」「四路全失败 → 红」这两条最容易写反的组合。
 */
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit

const at = (hour: number): string => new Date(Date.UTC(2026, 11, 9, hour, 0)).toISOString()

function positioningAvailable(stale = false): DashboardPositioningViewState {
  return {
    state: 'available', window: '7d',
    btc: [{ observedAt: at(2), notionalUsd: 5.2e9 }, { observedAt: at(1), notionalUsd: 5.24e9 }],
    eth: [{ observedAt: at(2), notionalUsd: 2.1e9 }, { observedAt: at(1), notionalUsd: 2.12e9 }],
    pointAt: at(1),
    hints: [],
    hiddenHits: 0,
    signal: { state: 'hidden' },
    ...(stale ? { staleSince: at(0) } : {}),
    onReload: () => undefined
  }
}

const positioningUnavailable: DashboardPositioningViewState = {
  state: 'unavailable', cause: 'query-failed', onReload: () => undefined
}

const fundingAvailable: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: at(1), ratePercent: 0.0082, paymentDirection: 'long-pays-short' }],
  eth: [{ observedAt: at(1), ratePercent: -0.0042, paymentDirection: 'short-pays-long' }]
}

const fundingUnavailable: DashboardFundingRateHistoryState = { state: 'unavailable' }

function ratioSource(kind: 'available' | 'unavailable' | 'idle'): { state: DashboardRatioState; reload: () => void } {
  if (kind !== 'available') return { state: { state: kind }, reload: () => undefined }
  const points = Array.from({ length: 4 }, (_, index) => ({
    observedAt: new Date(Date.parse('2026-12-09T00:00:00.000Z') + index * 3_600_000).toISOString(),
    ratio: 2.4 + index * 0.01
  }))
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: at(3), asset: 'btc', barMs: 3_600_000, windowMs: 604_800_000,
        points: { topPositions: points, topAccounts: points, allAccounts: points }
      }
    },
    reload: () => undefined
  }
}

function liquidationSource(kind: 'available' | 'unavailable'): { state: DashboardLiquidationState; reload: () => void } {
  if (kind === 'unavailable') return { state: { state: 'unavailable' }, reload: () => undefined }
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: at(3), asset: 'btc', lastPrice: 45_900,
        rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
        levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }]
      }
    },
    reload: () => undefined
  }
}

const roots: Root[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(extra: Readonly<Record<string, unknown>> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(CockpitCardSlot, {
      text: CARD, asset: 'btc', onAssetChange: () => undefined,
      ...extra
    } as never))
  })
  return host
}

const light = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-card-head-light] [data-card-status-light]')
const toneOf = (host: HTMLElement): string | null => light(host)?.getAttribute('data-tone') ?? null

describe('合约驾驶舱卡头灯：按四路源通不通判档，不按某一路读数失败判红', () => {
  it('四路都通且数据新 → 绿', async () => {
    const host = await mount({
      positioning: positioningAvailable(),
      funding: fundingAvailable,
      ratio: ratioSource('available'),
      liquidation: liquidationSource('available')
    })
    expect(toneOf(host)).toBe('ok')
  })

  it('三路不通、一路通 → 黄，不是红', async () => {
    const host = await mount({
      positioning: positioningUnavailable,
      funding: fundingUnavailable,
      ratio: ratioSource('available'),
      liquidation: liquidationSource('unavailable')
    })
    expect(toneOf(host)).toBe('warn')
  })

  it('四路全都调不通 → 红', async () => {
    const host = await mount({
      positioning: positioningUnavailable,
      funding: fundingUnavailable,
      ratio: ratioSource('unavailable'),
      liquidation: liquidationSource('unavailable')
    })
    expect(toneOf(host)).toBe('bad')
  })

  it('四路都未接（宿主一份都没给）→ 灰', async () => {
    const host = await mount()
    expect(toneOf(host)).toBe('muted')
  })

  it('一路未接（多空比没启用）、其余三路通 → 黄', async () => {
    const host = await mount({
      positioning: positioningAvailable(),
      funding: fundingAvailable,
      ratio: ratioSource('idle'),
      liquidation: liquidationSource('available')
    })
    expect(toneOf(host)).toBe('warn')
  })

  it('四路都通但持仓是旧读数 → 黄', async () => {
    const host = await mount({
      positioning: positioningAvailable(true),
      funding: fundingAvailable,
      ratio: ratioSource('available'),
      liquidation: liquidationSource('available')
    })
    expect(toneOf(host)).toBe('warn')
  })

  it('读屏名来自平台词表，不是空串', async () => {
    const host = await mount({
      positioning: positioningAvailable(),
      funding: fundingAvailable,
      ratio: ratioSource('available'),
      liquidation: liquidationSource('available')
    })
    expect(light(host)?.getAttribute('aria-label')).toBe('正常')
  })
})
