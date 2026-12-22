// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { DogDetailDrawer, DogDetailPage, derivativesText } from '@capabilities/derivatives/ui'
import type {
  CockpitExtraProps, DashboardFundingRateHistoryState, DashboardPositioningViewState,
  DogDetailContentProps
} from '@capabilities/derivatives/ui'
import type { useDashboardFootprint } from '../../read/useDashboardFootprint'
import type { useDashboardLiquidationOverlay } from '../../read/useDashboardLiquidationOverlay'
import type { useDashboardRatio } from '../../read/useDashboardRatio'
import {
  dogDetailFit, dogDetailFootprintFrame, formatFundingRate, formatSignedPercent
} from './dogDetailModel'
import { dogDetailMapThresholds } from './DogDetailMapChart'
import { slotKindOf } from './DogDetailSlot'


class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub

const at = (iso: string): string => iso
const AS_OF = '2026-12-22T10:00:00.000Z'
const POSITIONING: DashboardPositioningViewState = {
  state: 'available', window: '24h',
  btc: [
    { observedAt: at('2026-12-22T09:00:00.000Z'), notionalUsd: 4.94e9 },
    { observedAt: at('2026-12-22T10:00:00.000Z'), notionalUsd: 4.98e9 }
  ],
  eth: [{ observedAt: at('2026-12-22T10:00:00.000Z'), notionalUsd: 3.89e9 }],
  changeBtc: { h1Pct: 0.2, h24Pct: -0.9 }, changeEth: { h1Pct: 0.1, h24Pct: -1.6 },
  hints: [], hiddenHits: 0, signal: { state: 'hidden' },
  pointAt: AS_OF, newestReadingAt: AS_OF, onReload: () => undefined
}
const FUNDING: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [
    { observedAt: at('2026-12-18T08:00:00.000Z'), ratePercent: 0.0006, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-19T16:00:00.000Z'), ratePercent: 0.0007, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-20T00:00:00.000Z'), ratePercent: 0.0008, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-22T10:00:00.000Z'), ratePercent: 0.0011, paymentDirection: 'long-pays-short' }
  ],
  eth: [
    { observedAt: at('2026-12-18T08:00:00.000Z'), ratePercent: 0.0003, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-19T16:00:00.000Z'), ratePercent: 0.0004, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-20T00:00:00.000Z'), ratePercent: 0.0005, paymentDirection: 'long-pays-short' },
    { observedAt: at('2026-12-22T10:00:00.000Z'), ratePercent: 0.0006, paymentDirection: 'long-pays-short' }
  ]
}
const ratioPoint = (hour: number, value: number) => ({ observedAt: at(`2026-12-22T${String(hour).padStart(2, '0')}:00:00.000Z`), ratio: value })
const RATIO = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: AS_OF, asset: 'btc', barMs: 3_600_000, windowMs: 7 * 86_400_000,
      points: {
        topPositions: [ratioPoint(8, 2.5), ratioPoint(9, 2.6)],
        topAccounts: [ratioPoint(8, 1.9), ratioPoint(9, 1.95)],
        allAccounts: [ratioPoint(8, 1.5), ratioPoint(9, 1.6)]
      }
    }
  },
  reload: () => undefined
} as unknown as ReturnType<typeof useDashboardRatio>
const FOOTPRINT = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: AS_OF, windowMs: 7 * 86_400_000, barMs: 3_600_000, bars: 168,
      bands: {
        btc: [
          { lowPrice: 46900, highPrice: 47200, buyVolume: 1500, sellVolume: 900 },
          { lowPrice: 47200, highPrice: 47500, buyVolume: 2200, sellVolume: 1000 }
        ],
        eth: []
      }
    }
  },
  reload: () => undefined
} as unknown as ReturnType<typeof useDashboardFootprint>
const LIQUIDATION = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 47000, rangeLow: 40000, rangeHigh: 55000,
      notionalUnit: 'usd', estimated: true,
      levels: [
        { price: 44000, notionalUsd: 35_700_000 },
        { price: 46000, notionalUsd: 12_000_000 },
        { price: 49000, notionalUsd: 55_540_000 }
      ]
    }
  },
  reload: () => undefined
} as unknown as ReturnType<typeof useDashboardLiquidationOverlay>
const ORDERS = Array.from({ length: 30 }, (_, index) => ({
  createdAt: new Date(Math.floor((Date.now() - (index + 1) * 60_000) / 1000) * 1000).toISOString(),
  side: index % 2 === 0 ? 'long' as const : 'short' as const,
  price: 46600 + index,
  qtyBase: 1,
  volUsd: 1_000_000 + index * 10_000,
  cexname: index === 29 ? 'ExchangeWithAVeryLongNameForEllipsis' : 'Binance'
}))
const EXTRAS: CockpitExtraProps = {
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [
      { bucketAt: at('2026-12-22T09:00:00.000Z'), longUsd: 41_700_000, shortUsd: 2_000_000 },
      { bucketAt: at('2026-12-22T10:00:00.000Z'), longUsd: 3_000_000, shortUsd: 5_000_000 }
    ]
  },
  liquidationOrders: { state: 'available', asOf: AS_OF, stale: false, value: ORDERS },
  whale: {
    scope: 'hyperliquid-only',
    bands: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ direction: 'long', priceBandLow: 42_900, positions: 1, sizeBase: 1500, positionUsd: 69_400_000, marginUsd: 1 }]
    },
    top: {
      state: 'available', asOf: AS_OF, stale: false,
      value: [{ userId: 'whale-1', direction: 'long', entryPrice: 42_900, leverage: 20, liquidationPrice: 30_000, sizeBase: 1500, positionUsd: 69_400_000 }]
    }
  },
  liquidationHeatmap: {
    state: 'available', asOf: AS_OF, stale: false,
    value: {
      priceBands: [{ lowPrice: 46000, highPrice: 46500 }, { lowPrice: 46500, highPrice: 47000 }],
      bucketAt: [at('2026-12-22T08:00:00.000Z'), at('2026-12-22T09:00:00.000Z')],
      cells: [[120_000_000, 236_500_000], [0, 300_000_000]]
    }
  }
}
const HOST: DogDetailContentProps = {
  positioning: POSITIONING, funding: FUNDING, ratio: RATIO, footprint: FOOTPRINT,
  liquidation: LIQUIDATION, extras: EXTRAS, quote: { price: 47000 }, runtime: { running: true }
}

const mounted: { root: ReturnType<typeof createRoot>; host: HTMLElement }[] = []
async function mount(props: DogDetailContentProps = HOST): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(DogDetailPage, props) }))
  })
  mounted.push({ root, host })
  return host
}
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await act(async () => { item.root.unmount() })
    item.host.remove()
  }
})

describe('戌狗详情页：真实数据、演示标记与几何', () => {
  it('接真实读口：顶栏时刻/段数、四格、列表、图表都有真实数字；没有演示标记', async () => {
    const host = await mount()
    const text = host.textContent ?? ''
    // 顶栏：newestReadingAt（UTC 统一格式化）+ 区块表长度 9 段 + 24h 次数/最大单笔
    expect(text).toContain('2026-12-22 10:00 GMT')
    expect(text).toContain('· 9 段')
    expect(text).toContain('近 24 小时：')
    expect(text).toContain('30 次')
    expect(text).toContain('$1.3M')
    // 本职四格：费率 4 位有效数字（不乘 100）、方向词、同一个 h24Pct、signal 口径
    expect(text).toContain('+0.0011%')
    expect(text).toContain('多头付费')
    expect(text).toContain('$4.98B')
    expect(text).toContain('−0.9%')
    expect(text).toContain('没有命中')
    // 榜单与图表：真实行全部渲染（不是演示 8 条），最新一行也在
    expect(host.querySelectorAll('.lr-row')).toHaveLength(30)
    expect(text).toContain('$1.0M')
    expect(text).toContain('46,600')
    expect(text).toContain('20x')
    expect(text).toContain('1.5K 枚')
    // 口径保留；演示标记与 ETH 演示提示不出现
    expect(text).toContain('最近 100 条 · 单所样本')
    expect(text).toContain('仅 Hyperliquid 链上样本，非全市场')
    expect(text).toContain('估算 · 非交易所强平数据')
    expect(text).toContain('不分杠杆档（源里没有杠杆维度）')
    for (const marker of ['设计演示', '未接入线上', '截图读数', '仅列出截图中可读的 8 条', '截图里只有 BTC', '清算层 · 示意']) {
      expect(text).not.toContain(marker)
    }
    expect(host.querySelector('#ethNote')).toBeNull()
    // 有真实 running 才出现「盯盘中」
    expect(text).toContain('盯盘中')
    // 清算层开关接真实读口：可用时是平台 Switch（role=switch），不是自绘 checkbox
    expect(host.querySelector('#m-vp [role="switch"]')).not.toBeNull()
  })

  it('两档画布按容器尺寸等比缩放（1080×1895 / 1728×1080 都是 s=1）', () => {
    expect(dogDetailFit(1080, 1895)).toMatchObject({ landscape: false, scale: 1, dw: 1080, dh: 1895, left: 0, top: 0 })
    expect(dogDetailFit(1728, 1080)).toMatchObject({ landscape: true, scale: 1, dw: 1728, dh: 1080 })
    const small = dogDetailFit(1440, 900)
    expect(small.landscape).toBe(true)
    expect(small.scale).toBeCloseTo(900 / 1080)
    expect(small.dw).toBeCloseTo(1440 / small.scale)
    expect(dogDetailFit(1920, 1080).dw).toBeCloseTo(1920)
    const tall = dogDetailFit(800, 800)
    expect(tall.landscape).toBe(false)
    expect(tall.scale).toBeCloseTo(Math.min(800 / 1080, 800 / 1895))
  })

  it('7天/24小时真换图表窗口，BTC/ETH 真换读数（不是只换选中态）', async () => {
    const host = await mount({ ...HOST, window: undefined })
    const bars = (): number => host.querySelectorAll('#frChart svg rect').length
    expect(bars()).toBe(2)
    const rangeButtons = [...host.querySelectorAll('#rangeSeg button')]
    const btn7 = rangeButtons.find((button) => button.textContent === '7天')!
    await act(async () => { btn7.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(btn7.getAttribute('aria-pressed')).toBe('true')
    expect(bars()).toBe(8)
    const onAssetChange = vi.fn()
    function AssetHarness(): React.ReactElement {
      const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
      return createElement(DogDetailPage, {
        ...HOST, asset,
        onAssetChange: (next) => { onAssetChange(next); setAsset(next) }
      })
    }
    const host2 = document.createElement('div')
    document.body.appendChild(host2)
    const root2 = createRoot(host2)
    await act(async () => {
      root2.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(AssetHarness) }))
    })
    mounted.push({ root: root2, host: host2 })
    const ethButton = [...host2.querySelectorAll('#coinSeg button')].find((button) => button.textContent === 'ETH')!
    await act(async () => { ethButton.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(ethButton.getAttribute('aria-pressed')).toBe('true')
    expect(onAssetChange).toHaveBeenCalledWith('eth')
  })

  it('列表框内可滚动且可键盘聚焦；缺数据写未接，不出现假 0 或演示状态', async () => {
    const host = await mount()
    const liveList = host.querySelector<HTMLElement>('.liq-list')!
    expect(liveList.getAttribute('tabindex')).toBe('0')
    expect(liveList.getAttribute('aria-label')).toBe(derivativesText['zh-CN'].cockpitDrawer.anchorOrders)
    expect(host.querySelector<HTMLElement>('.whale')?.getAttribute('tabindex')).toBe('0')

    const empty = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      ratio: { state: { state: 'unavailable' }, reload: () => undefined },
      footprint: { state: { state: 'unavailable' }, reload: () => undefined },
      liquidation: { state: { state: 'unavailable' }, reload: () => undefined },
      extras: {
        asOf: '', liquidationBars: { state: 'not-configured' }, liquidationOrders: { state: 'not-configured' },
        whale: { scope: 'hyperliquid-only', bands: { state: 'not-configured' }, top: { state: 'not-configured' } }
      },
      quote: undefined,
      runtime: undefined
    })
    const text = empty.textContent ?? ''
    expect(text).not.toContain('盯盘中')
    expect(text).not.toContain('设计演示')
    // loading 走平台 LoadingState（不写成未接），其余未接是运行状态/列表状态
    expect(empty.querySelector('.duty-grid .loading-state')).not.toBeNull()
    expect(empty.querySelector('.oi-cards .loading-state')).not.toBeNull()
    expect(empty.querySelector('#dogStatus')?.textContent).toBe('未接')
    expect(empty.querySelector('#m-live .state-view--error')).not.toBeNull()
    expect(empty.querySelectorAll('.lr-row')).toHaveLength(0)
  })

  it('数值格式：真 0 才写 0，费率按 4 位有效数字；强平判定口吻来自 signal', () => {
    expect(formatFundingRate(0)).toBe('0%')
    expect(formatFundingRate(0.001)).toBe('+0.001%')
    expect(formatFundingRate(-0.0042)).toBe('−0.0042%')
    expect(formatSignedPercent(-0.89)).toBe('−0.9%')
    expect(formatSignedPercent(0.2)).toBe('+0.2%')
  })

  it('源码守卫：详情目录没有 trace 演示数组、演示文案或写死的时间/阈值', () => {
    const dir = import.meta.dirname
    const files = readdirSync(dir).filter((name) => /\.(ts|tsx|css)$/u.test(name) && !name.includes('.test.'))
    const forbidden = ['设计演示', '截图读数', '仅列出截图中可读', '截图里只有 BTC', 'TRACE', 'liqRows', 'statuses = [', '清算层 · 示意']
    for (const name of files) {
      const content = readFileSync(join(dir, name), 'utf8')
      for (const marker of forbidden) expect(content, `${name} 出现演示残留：${marker}`).not.toContain(marker)
    }
  })
})

describe('界面设计复签项 D1–D8', () => {
  it('D1：命中时副标题是方向词；OI 卡片状态胶囊按真实资金费率/持仓状态派生', async () => {
    const alertPositioning: DashboardPositioningViewState = {
      ...POSITIONING,
      signal: { state: 'alert', asset: 'btc', direction: 'long', dropPct: 2, volumeMultiple: 3, observedAt: AS_OF }
    }
    const host = await mount({ ...HOST, positioning: alertPositioning })
    const cells = [...host.querySelectorAll('.duty .dk')]
    expect(cells[3]!.textContent).toContain('命中')
    expect(cells[3]!.textContent).toContain('多头爆仓')
    expect(cells[3]!.textContent).not.toContain('中性')

    const refilling: DashboardPositioningViewState = {
      ...POSITIONING,
      changeBtc: { h1Pct: 1, h24Pct: 6 }
    }
    const host2 = await mount({ ...HOST, positioning: refilling })
    const tag = host2.querySelector('.oi-card.btc .tag')?.textContent ?? ''
    expect(tag).toContain('杠杆回补')
    expect(tag).not.toBe('− 中性')
  })

  it('D2/R1：running=false 与没有运行时读口分开；加载走 LoadingState，空与读失败分开且不互相顶掉', async () => {
    const idle = await mount({ ...HOST, runtime: { running: false } })
    expect(idle.querySelector('#dogStatus')?.textContent).toBe('未在值班')
    expect(idle.textContent).not.toContain('盯盘中')

    // R1：比率/成交密集带/清算层的初始 idle 与 extras 首帧 loading 都走 LoadingState，不是错误态
    expect(slotKindOf('idle')).toBe('loading')
    expect(slotKindOf('loading')).toBe('loading')
    expect(slotKindOf('unavailable')).toBe('error')

    // R2：空与读失败分别标在各自格/行；四格与两张卡始终在（不被整块顶掉）
    const empty = await mount({
      ...HOST,
      positioning: { state: 'empty', onReload: () => undefined },
      funding: { state: 'empty' }
    })
    const emptyCells = [...empty.querySelectorAll('.duty .dk')]
    expect(emptyCells).toHaveLength(4)
    expect(emptyCells[0]!.textContent).toContain('—')
    expect(emptyCells[3]!.textContent).toContain('这段时间没有记录')
    expect(empty.querySelectorAll('.oi-card')).toHaveLength(2)
    expect(empty.querySelector('#oiChart .state-view--empty')).not.toBeNull()
    expect(empty.querySelector('#frChart .state-view--empty')).not.toBeNull()

    const failed = await mount({
      ...HOST,
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined },
      funding: { state: 'unavailable' }
    })
    expect([...failed.querySelectorAll('.duty .dk')].every((cell) => cell.textContent?.includes('未接'))).toBe(true)
    expect(failed.querySelectorAll('.duty .state-view')).toHaveLength(0)
    expect(failed.querySelector('#oiChart .state-view--error')).not.toBeNull()
    expect(failed.querySelector('#frChart .state-view--error')).not.toBeNull()

    // 任一路失败不顶掉另一路：funding 失败时持仓三格还在
    const fundingFailed = await mount({ ...HOST, funding: { state: 'unavailable' } })
    const cells = [...fundingFailed.querySelectorAll('.duty .dk')]
    expect(cells[0]!.textContent).toContain('未接')
    expect(cells[1]!.textContent).toContain('$4.98B')
    expect(cells[2]!.textContent).toContain('−0.9%')
    const rateCards = fundingFailed.querySelectorAll('.oi-card .oi-fr b')
    expect(rateCards[0]!.textContent).toContain('未接')
    expect(fundingFailed.querySelector('.oi-card .oi-row b')?.textContent).toContain('$4.98B')

    // 反过来 positioning 失败时资金费率那一格还在
    const positioningFailed = await mount({
      ...HOST,
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined }
    })
    const pCells = [...positioningFailed.querySelectorAll('.duty .dk')]
    expect(pCells[0]!.textContent).toContain('+0.0011%')
    expect(pCells[1]!.textContent).toContain('未接')
    expect(positioningFailed.querySelector('.oi-card .oi-fr b')?.textContent).toContain('+0.0011%')
    expect(positioningFailed.querySelector('.oi-card .oi-row b')?.textContent).toContain('未接')

    const loading = await mount({ ...HOST, positioning: { state: 'loading' }, funding: { state: 'loading' } })
    expect(loading.querySelectorAll('.duty .dk')).toHaveLength(4)
    expect(loading.querySelectorAll('.duty-grid .loading-state')).toHaveLength(4)
    expect(loading.querySelectorAll('.oi-cards .loading-state').length).toBeGreaterThan(0)
  })

  it('R1：真实初值（所有读口尚未返回）显示加载，不先闪错误态', async () => {
    const globals = window as unknown as { platform?: unknown }
    const original = globals.platform
    globals.platform = { products: { invoke: () => new Promise(() => undefined) } }
    try {
      const host = await mount({})
      expect(host.querySelectorAll('.state-view--error')).toHaveLength(0)
      expect(host.querySelectorAll('.loading-state').length).toBeGreaterThan(0)
      for (const id of ['#m-live', '#m-whale', '#histBars', '#heatMap', '#oiChart', '#frChart', '#liqMap', '#lsrChart', '#vpChart']) {
        expect(host.querySelector(`${id} .loading-state`), `${id} 首帧应为加载`).not.toBeNull()
      }
    } finally {
      globals.platform = original
    }
  })

  it('D3：地图阈值未就绪时不显示假 0；真实数据才出现柱子图例', async () => {
    expect(dogDetailMapThresholds([{ price: 1, notionalUsd: 0 }])).toBeUndefined()
    const unavailable = await mount({
      ...HOST,
      liquidation: { state: { state: 'unavailable' }, reload: () => undefined }
    })
    expect(unavailable.querySelector('#m-liqmap .legend')?.textContent).not.toContain('柱子：小档')
    expect(unavailable.querySelector('#m-liqmap .legend')?.textContent).not.toMatch(/≤0/u)
    const ready = await mount()
    expect(ready.querySelector('#m-liqmap .legend')?.textContent).toContain('柱子：小档')
  })

  it('D4：空数组显示空态；巨鲸两侧分别有状态，不静默少内容', async () => {
    const liveEmpty = await mount({
      ...HOST,
      extras: {
        ...EXTRAS,
        liquidationOrders: { state: 'available', asOf: AS_OF, stale: false, value: [] }
      }
    })
    expect(liveEmpty.querySelector('#m-live .state-view--empty')).not.toBeNull()

    const whaleHalf = await mount({
      ...HOST,
      extras: {
        ...EXTRAS,
        whale: {
          scope: 'hyperliquid-only',
          bands: { state: 'available', asOf: AS_OF, stale: false, value: [] },
          top: EXTRAS.whale.top
        }
      }
    })
    expect(whaleHalf.querySelector('#m-whale .state-view--empty')).not.toBeNull()
    expect(whaleHalf.querySelector('#m-whale .wh-row')?.textContent).toContain('20x')

    const whaleError = await mount({
      ...HOST,
      extras: {
        ...EXTRAS,
        whale: {
          scope: 'hyperliquid-only',
          bands: { state: 'not-configured' },
          top: EXTRAS.whale.top
        }
      }
    })
    expect(whaleError.querySelector('#m-whale .state-view--error')).not.toBeNull()
    expect(whaleError.querySelector('#m-whale .wh-row')?.textContent).toContain('20x')
  })

  it('D5：真实比值低于 1 时也画出 1.0 基准虚线与刻度', async () => {
    const lowRatio = {
      state: {
        state: 'available',
        result: {
          state: 'available', asOf: AS_OF, asset: 'btc', barMs: 3_600_000, windowMs: 7 * 86_400_000,
          points: {
            topPositions: [ratioPoint(8, 0.5), ratioPoint(9, 0.6)],
            topAccounts: [ratioPoint(8, 0.4), ratioPoint(9, 0.45)],
            allAccounts: [ratioPoint(8, 0.3), ratioPoint(9, 0.35)]
          }
        }
      },
      reload: () => undefined
    } as unknown as ReturnType<typeof useDashboardRatio>
    const host = await mount({ ...HOST, ratio: lowRatio })
    const ticks = [...host.querySelectorAll('#lsrChart svg text')].map((node) => node.textContent)
    expect(ticks).toContain('1.0')
    expect(host.querySelector('#lsrChart svg line[stroke-dasharray="3 4"]')).not.toBeNull()
  })

  it('D6/D7：成交密集带两档画布、抽屉居中偏移按同一公式', () => {
    expect(dogDetailFootprintFrame(false, { w: 1, h: 1 })).toEqual({ w: 320, h: 300, top: 16, bottom: 262, maxHalf: 54 })
    expect(dogDetailFootprintFrame(true, { w: 366, h: 166 })).toEqual({ w: 366, h: 166, top: 12, bottom: 138, maxHalf: 125 })
    expect(dogDetailFootprintFrame(true, { w: 0, h: 0 })).toMatchObject({ w: 320, h: 300 })
    const drawerFit = dogDetailFit(1408, 900)
    expect(drawerFit.landscape).toBe(true)
    expect(drawerFit.top).toBeCloseTo((900 - 1080 * drawerFit.scale) / 2)
    expect(drawerFit.top).toBeGreaterThan(0)
    expect(dogDetailFit(1080, 1895).top).toBe(0)
  })

  it('R3：抽屉按画布居中（--zd-drawer-top = fit.top），顶栏高只按 64×scale，关闭键不再偏', async () => {
    const proto = HTMLElement.prototype
    const widthDesc = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const heightDesc = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 1440 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 900 })
    try {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      await act(async () => {
        root.render(createElement(ShellTimeZoneProvider, {
          timeZone: 'UTC',
          children: createElement(DogDetailDrawer, { ...HOST, onClose: () => undefined })
        }))
      })
      mounted.push({ root, host })
      const fit = dogDetailFit(1408, 900)
      const scope = host.querySelector<HTMLElement>('.zd-drawer-scope')!
      expect(scope.style.getPropertyValue('--zd-drawer-top')).toBe(`${fit.top}px`)
      expect(fit.top).toBeGreaterThan(0)
      const head = host.querySelector<HTMLElement>('.zd-drawer-head')!
      expect(parseFloat(head.style.height)).toBeCloseTo(64 * fit.scale)
      // 选择器必须命中真实抽屉 DOM（旧的 :has(> .zd-drawer-head) 不命中，会在这里红）
      const css = readFileSync(join(import.meta.dirname, 'dogDetailExtra.css'), 'utf8')
      const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//gu, ' ')
      const drawerSelectors = [...cssNoComments.matchAll(/([^{}]+)\{/gu)].map((match) => match[1]!.trim())
        .filter((selector) => selector.includes('.side-drawer') && !selector.startsWith('@'))
      expect(drawerSelectors.length).toBeGreaterThanOrEqual(4)
      for (const selector of drawerSelectors) {
        expect(host.querySelector(selector), `${selector} 没有命中真实抽屉 DOM`).not.toBeNull()
      }
      expect(css).not.toContain(':has(> .zd-drawer-head)')
    } finally {
      if (widthDesc === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', widthDesc)
      if (heightDesc === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', heightDesc)
    }
  })

  it('D8：BTC/ETH 与 7天/24小时走平台 Segmented（roving tabindex），不自绘分段', async () => {
    const host = await mount()
    const coin = host.querySelector('#coinSeg .segmented')
    expect(coin).not.toBeNull()
    const buttons = [...host.querySelectorAll('#coinSeg .segmented__item')]
    expect(buttons).toHaveLength(2)
    expect(buttons[0]!.getAttribute('tabindex')).toBe('0')
    expect(buttons[1]!.getAttribute('tabindex')).toBe('-1')
    expect(host.querySelector('#rangeSeg .segmented')).not.toBeNull()
  })
})

describe('戌狗详情抽屉壳：顶栏进 headerSlot、主体进正文、关闭归 SideDrawer', () => {
  it('同一份内容；关闭键在壳上，Esc 触发 onClose', async () => {
    const onClose = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(DogDetailDrawer, { ...HOST, onClose })
      }))
    })
    mounted.push({ root, host })
    expect(host.querySelectorAll('.top')).toHaveLength(1)
    expect(host.querySelectorAll('.main')).toHaveLength(1)
    expect(host.querySelector('.side-drawer')).not.toBeNull()
    expect(host.textContent).toContain('持仓名义额与资金费率')
    const closeButton = host.querySelector<HTMLButtonElement>('.side-drawer__controls button')
    expect(closeButton).not.toBeNull()
    await act(async () => { closeButton!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onClose).toHaveBeenCalled()
  })
})
