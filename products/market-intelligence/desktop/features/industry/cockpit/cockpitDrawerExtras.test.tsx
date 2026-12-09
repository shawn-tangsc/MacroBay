// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from './CockpitDrawerSections'
import type { CockpitExtraProps } from './cockpitExtraData'

/**
 * 抽屉第 ⑥–⑧ 段（2026-12-09）：爆仓历史柱 / 实时爆仓列表 / 巨鲸持仓。
 *
 * 判据三条，都对应用户口径：
 * - 三块**各自**三态，一块空不许把另外两块拖成空；
 * - 口径限制必须上屏（「最近 100 条 · 单所样本」「仅 Hyperliquid 链上样本，非全市场」），
 *   被爆人数 / 全市场最大单笔**不许出现**（没有源）；
 * - 三块都有自己的锚点，能跳。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const AS_OF = '2026-12-09T05:00:00.000Z'

const bucketAt = (hoursAgo: number): string =>
  new Date(Date.parse(AS_OF) - hoursAgo * 3_600_000).toISOString()

const extras: CockpitExtraProps = {
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [0, 1, 2].map((index) => ({
      bucketAt: bucketAt(index), longUsd: 1.2e7 * (index + 1), shortUsd: 8.5e6 * (index + 1)
    }))
  },
  liquidationOrders: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ createdAt: AS_OF, side: 'long', price: 45_200, qtyBase: 0.42, volUsd: 1.9e6, cexname: 'Binance' }]
  },
  whale: {
    scope: 'hyperliquid-only',
    bands: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ direction: 'short', priceBandLow: 52_000, positions: 3, sizeBase: 120, positionUsd: 6.2e6, marginUsd: 8e5 }]
    },
    top: { state: 'empty', asOf: AS_OF }
  }
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(input: Readonly<{ extras?: CockpitExtraProps }> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING,
      ...(input.extras === undefined ? {} : { extras: input.extras })
    }) }))
  })
  return host
}

describe('抽屉第 ⑥–⑧ 段', () => {
  it('三块都画出来：柱、列表、巨鲸档位；口径限制上屏', async () => {
    const host = await mount({ extras })
    const bars = host.querySelector('[data-cockpit-extras="liquidation-bars"]')
    expect(bars, '爆仓历史柱没画').not.toBeNull()
    expect(bars!.querySelectorAll('[data-bar]').length).toBe(3)
    // 多空分开画：每一桶两根柱。
    expect(bars!.querySelectorAll('.mi-cockpit-drawer__bar-long').length).toBe(3)
    expect(bars!.querySelectorAll('.mi-cockpit-drawer__bar-short').length).toBe(3)

    const list = host.querySelector('[data-cockpit-extras="liquidation-orders"]')
    expect(list?.querySelectorAll('li').length).toBe(1)
    const text = host.textContent ?? ''
    expect(text, '口径限制没上屏').toContain(DRAWER.ordersScope)
    expect(text).toContain(DRAWER.whaleScope)
    // 没有源的字段一律不许出现。
    expect(text).not.toContain('被爆人数')
    expect(text).not.toContain('全市场最大')
    expect(host.querySelector('[data-cockpit-extras="whale-bands"]')?.querySelectorAll('li').length).toBe(1)
  })

  it('三块各自三态：巨鲸 Top 是空的，另外两块照常画', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="whale-top"]'), '空的那块要写「这段时间没有记录」').not.toBeNull()
    expect(host.querySelector('[data-cockpit-gap="whale-top"]')?.textContent).toBe(DRAWER.extrasEmpty)
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]'), '别的块被拖空了').not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-orders"]')).not.toBeNull()
  })

  it('没有数据：三块都写未接，不写 0、不画空轴', async () => {
    const host = await mount()
    for (const gap of ['liquidation-bars', 'liquidation-orders', 'whale-bands']) {
      const node = host.querySelector(`[data-cockpit-gap="${gap}"]`)
      expect(node, `${gap} 没有缺口句`).not.toBeNull()
      expect(node!.textContent).toContain(DRAWER.notConnected)
    }
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]')).toBeNull()
  })

  it('锚点导航带上三块新的，跳转目标存在', async () => {
    const host = await mount({ extras })
    for (const [id, label] of [
      ['liquidations', DRAWER.anchorLiquidationBars],
      ['orders', DRAWER.anchorOrders],
      ['whales', DRAWER.anchorWhale]
    ] as const) {
      const link = host.querySelector(`.mi-cockpit-drawer__nav a[data-cockpit-anchor="${id}"]`)
      expect(link, `${label} 没有锚点`).not.toBeNull()
      expect(host.querySelector(`[data-cockpit-section="${id}"]`), `${label} 的段落不存在`).not.toBeNull()
      expect(link?.textContent).toBe(label)
    }
  })
})
