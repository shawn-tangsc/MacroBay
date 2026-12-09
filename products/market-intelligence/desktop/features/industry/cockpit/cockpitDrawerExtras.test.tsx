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

async function mount(input: Readonly<{
  extras?: CockpitExtraProps
  liquidationRead?: Readonly<{ state: { state: 'available'; result: any }; reload: () => void }>
  /** 实时现价（宿主从行情快照读好交进来）；不给就是没有现价，图写未接。 */
  quote?: { price: number }
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING,
      ...(input.extras === undefined ? {} : { extras: input.extras }),
      ...(input.liquidationRead === undefined ? {} : { liquidationRead: input.liquidationRead }),
      ...(input.quote === undefined ? {} : { quote: input.quote })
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

  it('三块数据段的段落都在（导航条删了，锚点链接也没有了）', async () => {
    const host = await mount({ extras })
    for (const id of ['liquidations', 'orders', 'whales']) {
      expect(host.querySelector(`[data-cockpit-section="${id}"]`), `${id} 的段落不见了`).not.toBeNull()
    }
    expect(host.querySelector('[data-cockpit-anchor]')).toBeNull()
  })
})

describe('第 ② 段 · 清算地图（按故事线排在三只表之后）', () => {
  const levels = [
    { price: 44_000, notionalUsd: 9e8 },
    { price: 45_000, notionalUsd: 2e8 },
    { price: 46_000, notionalUsd: 4e8 },
    { price: 48_000, notionalUsd: 6e8 },
    { price: 49_000, notionalUsd: 3e8 }
  ]

  it('每个价位一条柱、现价虚线、上下最大清算区都由数据算出来', async () => {
    const host = await mount({
      extras,
      // 现价线只认行情快照那份（不再用清算快照的 `lastPrice`）：这里把两者给成同一个数，只测画法。
      quote: { price: 47_000 },
      liquidationRead: {
        state: { state: 'available', result: {
          state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47_000,
          rangeLow: 43_000, rangeHigh: 50_000, notionalUnit: 'usd', estimated: true, levels
        } },
        reload: () => undefined
      }
    })
    const map = host.querySelector('[data-cockpit-extras="liquidation-map"]')
    expect(map, '清算地图没画').not.toBeNull()
    expect(map!.getAttribute('data-levels')).toBe('5')
    expect(map!.querySelectorAll('[data-level-price]').length).toBe(5)
    // 现价虚线 + 标签
    expect(map!.getAttribute('data-last-price')).toBe('47000')
    expect(map!.querySelector('[data-price-label]')?.textContent).toBe('47,000')
    // 下方最大 = 44,000 那条（9e8），上方最大 = 48,000（6e8）；百分比由数据算
    // 两处最大清算区挪到图外了（不再压柱子），所以在整段里找。
    const below = host.querySelector('[data-zone="below"]')
    const above = host.querySelector('[data-zone="above"]')
    expect(below?.getAttribute('data-zone-price')).toBe('44000')
    expect(below?.textContent).toContain('44,000')
    expect(below?.textContent).toMatch(/−6\.38%/)
    expect(above?.getAttribute('data-zone-price')).toBe('48000')
    expect(above?.textContent).toMatch(/\+2\.13%/)
    // 两条累计曲线 + 图例（不分杠杆档 + 估算）
    expect(map!.querySelector('.mi-cockpit-drawer__map-cum-long')).not.toBeNull()
    expect(map!.querySelector('.mi-cockpit-drawer__map-cum-short')).not.toBeNull()
    // 图例在图外（带色块），所以整段文本里找。
    expect(host.textContent).toContain(DRAWER.mapLeverageNote)
    expect(host.textContent).toContain(DRAWER.heatmapEstimate)
    // 三条图例色块：多单 / 空单 / 三档柱子
    const swatches = [...host.querySelectorAll('[data-cockpit-legend="map"] i')].map((node) => node.getAttribute('data-swatch'))
    expect(swatches).toEqual(['l1', 'l2', 'l3', 'long', 'short'])
  })

  /** 用户 2026-12-09：清算快照的价最多差 5 小时；图里那条现价线与卡面必须是同一个价。 */
  it('现价线用行情快照那份：两份价不一致时以行情为准', async () => {
    const host = await mount({
      extras,
      quote: { price: 46_500 },
      liquidationRead: {
        state: { state: 'available', result: {
          state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47_000,
          rangeLow: 43_000, rangeHigh: 50_000, notionalUnit: 'usd', estimated: true, levels
        } },
        reload: () => undefined
      }
    })
    const map = host.querySelector('[data-cockpit-extras="liquidation-map"]')
    expect(map?.getAttribute('data-last-price')).toBe('46500')
    expect(map?.querySelector('[data-price-label]')?.textContent).toBe('46,500')
  })

  it('没有清算档位：这一段写未接，不画空轴', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="liquidation-map"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-map"]')).toBeNull()
  })
})

describe('第 ⑨ 段 · 清算热力图', () => {
  const heatmapExtras: CockpitExtraProps = {
    ...extras,
    liquidationHeatmap: {
      state: 'available',
      asOf: AS_OF,
      stale: false,
      value: {
        priceBands: [
          { lowPrice: 47_400, highPrice: 47_700 },
          { lowPrice: 47_100, highPrice: 47_400 },
          { lowPrice: 46_800, highPrice: 47_100 }
        ],
        bucketAt: [bucketAt(2), bucketAt(1), bucketAt(0)],
        // 行＝价位档、列＝时间桶；三列分别落在三档
        cells: [
          [1e6, 0, 8e6],
          [0, 3e6, 0],
          [2e6, 1e6, 0]
        ]
      }
    }
  }

  it('画成格子、三档都出现，图内标「估算 · 非交易所强平数据」', async () => {
    const host = await mount({ extras: heatmapExtras })
    const chart = host.querySelector('[data-cockpit-extras="liquidation-heatmap"]')
    expect(chart, '热力图画出来').not.toBeNull()
    expect(chart!.getAttribute('data-rows')).toBe('3')
    expect(chart!.getAttribute('data-columns')).toBe('3')
    const levels = [...chart!.querySelectorAll('[data-level]')].map((node) => node.getAttribute('data-level'))
    expect(levels.length, '0 值不该画格子').toBe(5)
    expect(new Set(levels)).toEqual(new Set(['1', '2', '3']))
    expect(host.textContent).toContain(DRAWER.heatmapEstimate)
  })

  it('没有热力图数据：这一段写未接，前面几块照常', async () => {
    const host = await mount({ extras })
    expect(host.querySelector('[data-cockpit-gap="liquidation-heatmap"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-extras="liquidation-bars"]')).not.toBeNull()
  })

  it('导航条已删：热力图与清算地图的段落仍在（跳转目标还在）', async () => {
    const host = await mount({ extras: heatmapExtras })
    expect(host.querySelector('nav')).toBeNull()
    expect(host.querySelector('[data-cockpit-section="heatmap"]')).not.toBeNull()
    expect(host.querySelector('[data-cockpit-section="map"]')).not.toBeNull()
  })

  it('金额只有一种写法：K / M / B 三档，一位小数', async () => {
    const many: CockpitExtraProps = {
      ...extras,
      liquidationOrders: {
        state: 'available', asOf: AS_OF, stale: false,
        value: [
          { createdAt: AS_OF, side: 'long', price: 45_000, qtyBase: 0.4, volUsd: 551_858, cexname: 'Binance' },
          { createdAt: AS_OF, side: 'short', price: 45_100, qtyBase: 0.4, volUsd: 1_400_000, cexname: 'Binance' }
        ]
      }
    }
    const host = await mount({ extras: many })
    const cells = [...host.querySelectorAll('[data-cockpit-extras="liquidation-orders"] li span')]
      .map((node) => node.textContent ?? '')
      .filter((value) => value.startsWith('$'))
    expect(cells.length).toBe(2)
    for (const value of cells) expect(value, `${value} 不是 K/M/B 写法`).toMatch(/^\$\d+(\.\d)?[KMB]$/)
    expect(cells).toContain('$551.9K')
    expect(cells).toContain('$1.4M')
  })

  it('爆仓历史柱脚下带时间段（从哪一桶到哪一桶）', async () => {
    const host = await mount({ extras })
    const caption = host.querySelector('[data-extras-peak]')
    expect(caption?.getAttribute('data-span-from')).toBe(bucketAt(2))
    expect(caption?.getAttribute('data-span-to')).toBe(bucketAt(0))
    expect(caption?.textContent).toMatch(/\d{4}-\d{2}-\d{2}/)
  })
})
