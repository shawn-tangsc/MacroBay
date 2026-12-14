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
 * 中表那格的清算读数（Chief 2026-12-14）：清算读是**库优先、库空才回落现取**，
 * 回落现取时这一格要写「正在取清算」，不能写「未接」——「在等」和「拿不到」是两件事。
 * 卡面其余部分不等它：这一格有自己的状态，别的表照常画。
 */
const CARD = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit
const at = (hour: number): string => new Date(Date.UTC(2026, 11, 14, hour, 0)).toISOString()

const positioning: DashboardPositioningViewState = {
  state: 'available', window: '7d',
  btc: [{ observedAt: at(2), notionalUsd: 5.2e9 }, { observedAt: at(1), notionalUsd: 5.24e9 }],
  eth: [{ observedAt: at(2), notionalUsd: 2.1e9 }, { observedAt: at(1), notionalUsd: 2.12e9 }],
  pointAt: at(1), hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
}
const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: at(1), ratePercent: 0.0082, paymentDirection: 'long-pays-short' }],
  eth: [{ observedAt: at(1), ratePercent: -0.0042, paymentDirection: 'short-pays-long' }]
}
const ratio: { state: DashboardRatioState; reload: () => void } = {
  state: { state: 'unavailable' },
  reload: () => undefined
}

function liquidation(kind: 'loading' | 'unavailable' | 'available'): { state: DashboardLiquidationState; reload: () => void } {
  if (kind !== 'available') return { state: { state: kind }, reload: () => undefined }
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
      positioning, funding, ratio,
      ...extra
    } as never))
  })
  return host
}

const mv1 = (host: HTMLElement): string => (host.querySelector('#mv1')?.textContent ?? '').trim()

describe('中表那格：清算在取 vs 拿不到', () => {
  it('清算正在回落现取：写「正在取清算」，不是「未接」', async () => {
    const host = await mount({ liquidation: liquidation('loading') })
    expect(mv1(host)).toBe(CARD.liquidationLoading)
    expect(mv1(host)).not.toBe(CARD.notConnected)
    // 中表只有这一行（两行里的第二行藏着），不是两行重复。空串不写文本，
    // 所以断的是它被藏起来——美术层里那行示例字不许再露出来。
    expect(host.querySelector<SVGTextElement>('#mv2')?.style.display).toBe('none')
  })

  it('清算这次没读到：仍然写「未接」——「在等」不许冒充「拿不到」', async () => {
    const host = await mount({ liquidation: liquidation('unavailable') })
    expect(mv1(host)).toBe(CARD.notConnected)
  })

  it('清算已到、行情有价：中表画真实距离，不被「正在取」顶掉', async () => {
    const host = await mount({ liquidation: liquidation('available'), quote: { price: 45_900 } })
    expect(mv1(host)).not.toBe(CARD.liquidationLoading)
    expect(mv1(host)).toMatch(/^−\d+\.\d{2}%$/)
  })
})
