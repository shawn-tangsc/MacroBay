// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { act, createElement, useState, type ReactElement } from 'react'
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
  dogDetailFit, dogDetailMapThresholds, formatFundingRate, formatSignedPercent
} from './dogDetailModel'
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
    expect(text).toContain('+0.00110%')
    expect(text).toContain('多头付费')
    expect(text).toContain('$4.98B')
    expect(text).toContain('−0.90000%')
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
    // 清算层开关接真实读口、默认打开：可用时是平台 Switch（role=switch），不是自绘 checkbox
    expect(host.querySelector('#m-vp [role="switch"]')).not.toBeNull()
    expect(host.querySelector('#m-vp [role="switch"]')?.getAttribute('aria-checked')).toBe('true')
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
    const positioning7d: DashboardPositioningViewState = {
      ...POSITIONING, window: '7d',
      btc: [{ observedAt: at('2026-12-20T00:00:00.000Z'), notionalUsd: 5.5e9 }],
      eth: [{ observedAt: at('2026-12-20T00:00:00.000Z'), notionalUsd: 4.2e9 }]
    }
    function WindowHarness(): ReactElement {
      const [window, setWindow] = useState<'24h' | '7d'>('24h')
      return createElement(DogDetailPage, {
        ...HOST, window,
        onWindowChange: setWindow,
        positioning: window === '7d' ? positioning7d : POSITIONING
      })
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(WindowHarness) }))
    })
    mounted.push({ root, host })
    const rangeButtons = [...host.querySelectorAll('#rangeSeg button')]
    const btn7 = rangeButtons.find((button) => button.textContent === '7天')!
    await act(async () => { btn7.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(btn7.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('$5.50B')
    const onAssetChange = vi.fn()
    function AssetHarness(): ReactElement {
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

  it('数值格式：固定 5 位小数（四舍五入到第 5 位）；四舍五入成 0 不带负号；强平判定口吻来自 signal', () => {
    expect(formatFundingRate(0)).toBe('0.00000%')
    expect(formatFundingRate(0.01)).toBe('+0.01000%')
    expect(formatFundingRate(0.00956)).toBe('+0.00956%')
    expect(formatFundingRate(0.000178)).toBe('+0.00018%')
    expect(formatFundingRate(-0.000422)).toBe('−0.00042%')
    expect(formatFundingRate(0.001982)).toBe('+0.00198%')
    expect(formatFundingRate(0.005297000000000001)).toBe('+0.00530%')
    expect(formatFundingRate(-0.000001)).toBe('0.00000%')
    expect(formatFundingRate(-0.000009)).toBe('−0.00001%')
    expect(formatFundingRate(0.001)).toBe('+0.00100%')
    expect(formatFundingRate(-0.0042)).toBe('−0.00420%')
    expect(formatSignedPercent(1.2659)).toBe('+1.26590%')
    expect(formatSignedPercent(0.6974)).toBe('+0.69740%')
    expect(formatSignedPercent(0)).toBe('0.00000%')
    expect(formatSignedPercent(-0.000001)).toBe('0.00000%')
    expect(formatSignedPercent(-0.89)).toBe('−0.89000%')
    expect(formatSignedPercent(0.2)).toBe('+0.20000%')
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
    expect(empty.querySelector('#m-oi .oi-charts .state-view--empty')).not.toBeNull()

    const failed = await mount({
      ...HOST,
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined },
      funding: { state: 'unavailable' }
    })
    expect([...failed.querySelectorAll('.duty .dk')].every((cell) => cell.textContent?.includes('未接'))).toBe(true)
    expect(failed.querySelectorAll('.duty .state-view')).toHaveLength(0)
    expect(failed.querySelector('#m-oi .oi-charts .state-view--error')).not.toBeNull()

    // 任一路失败不顶掉另一路：funding 失败时持仓三格还在
    const fundingFailed = await mount({ ...HOST, funding: { state: 'unavailable' } })
    const cells = [...fundingFailed.querySelectorAll('.duty .dk')]
    expect(cells[0]!.textContent).toContain('未接')
    expect(cells[1]!.textContent).toContain('$4.98B')
    expect(cells[2]!.textContent).toContain('−0.90000%')
    const rateCards = fundingFailed.querySelectorAll('.oi-card .oi-fr b')
    expect(rateCards[0]!.textContent).toContain('未接')
    expect(fundingFailed.querySelector('.oi-card .oi-row b')?.textContent).toContain('$4.98B')

    // 反过来 positioning 失败时资金费率那一格还在
    const positioningFailed = await mount({
      ...HOST,
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined }
    })
    const pCells = [...positioningFailed.querySelectorAll('.duty .dk')]
    expect(pCells[0]!.textContent).toContain('+0.00110%')
    expect(pCells[1]!.textContent).toContain('未接')
    expect(positioningFailed.querySelector('.oi-card .oi-fr b')?.textContent).toContain('+0.00110%')
    expect(positioningFailed.querySelector('.oi-card .oi-row b')?.textContent).toContain('未接')

    const loading = await mount({ ...HOST, positioning: { state: 'loading' }, funding: { state: 'loading' } })
    expect(loading.querySelectorAll('.duty .dk')).toHaveLength(4)
    expect(loading.querySelectorAll('.duty-grid .loading-state')).toHaveLength(4)
    expect(loading.querySelectorAll('.oi-cards .loading-state').length).toBeGreaterThan(0)
  })

  it('R1：真实初值（所有读口尚未返回）显示加载，不先闪错误态', async () => {
    const globals = window as unknown as { platform?: unknown }
    const original = globals.platform
    globals.platform = {
      products: { invoke: () => new Promise(() => undefined) },
      agentHall: { list: () => new Promise(() => undefined), detail: () => new Promise(() => undefined) }
    }
    try {
      const host = await mount({})
      expect(host.querySelectorAll('.state-view--error')).toHaveLength(0)
      expect(host.querySelectorAll('.loading-state').length).toBeGreaterThan(0)
      for (const id of ['#m-live', '#m-whale', '#m-hist', '#m-heat', '#m-oi', '#m-liqmap', '#m-lsr', '#m-vp', '#m-latest']) {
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

  it('D5：多空比复用旧图（真实比值低于 1 时仍画 1.0 基准）', async () => {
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
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    try {
      const host = await mount({ ...HOST, ratio: lowRatio })
      expect(host.querySelector('#m-lsr .mi-positioning-ratio')).not.toBeNull()
      expect(host.querySelector('#m-lsr .mi-positioning-ratio__balance')).not.toBeNull()
      expect(host.querySelector('#m-lsr .mi-positioning-ratio__balance-label')?.textContent).toBe('1.0')
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
  })

  it('D6：成交密集带复用旧图、按容器宽度铺满；清算地图也用旧图', async () => {
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    try {
      const host = await mount()
      expect(host.querySelector('#m-vp .mi-positioning-footprint')).not.toBeNull()
      const footprintSvg = host.querySelector('#m-vp .mi-positioning-footprint__plot svg')
      expect(footprintSvg?.getAttribute('width')).toBe('600')
      expect(host.querySelector('#m-liqmap .mi-cockpit-drawer__map')).not.toBeNull()
      expect(host.querySelector('#m-heat .mi-cockpit-drawer__heatmap')).not.toBeNull()
      expect(host.querySelector('#m-hist .mi-cockpit-drawer__extras-chart')).not.toBeNull()
      expect(host.querySelector('#m-lsr .mi-positioning-ratio')).not.toBeNull()
      expect(host.querySelector('#m-oi .mi-positioning-panel__chart-body')).not.toBeNull()
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
  })

  it('D6b：每个图都有 hover（新增的清算地图/成交密集带补光标线与浮牌；旧图沿用旧 hover）', async () => {
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    const elems = Element.prototype
    const gb = Object.getOwnPropertyDescriptor(elems, 'getBoundingClientRect')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    Object.defineProperty(elems, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300, toJSON: () => ({}) })
    })
    try {
      const host = await mount()
      const footprintPlot = host.querySelector('#m-vp .mi-positioning-footprint__plot')!
      await act(async () => {
        footprintPlot.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300, clientY: 150 }))
      })
      expect(host.querySelector('#m-vp .mi-positioning-footprint__crosshair')).not.toBeNull()
      expect(host.querySelector('#m-vp .mi-positioning-footprint__readout')).not.toBeNull()
      const mapSvg = host.querySelector('#m-liqmap .mi-cockpit-drawer__map')!
      await act(async () => {
        mapSvg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 150 }))
      })
      expect(host.querySelector('#m-liqmap .mi-cockpit-drawer__map-crosshair')).not.toBeNull()
      expect(host.querySelector('#m-liqmap [data-map-tooltip]')).not.toBeNull()
      // 旧实现本来就有 hover 的四块：一一触发并核到浮牌
      const charts: readonly [string, string, 'mousemove' | 'pointermove', string][] = [
        ['#m-oi .mi-positioning-panel__chart svg', 'mousemove', 'mousemove', '#m-oi .mi-positioning-panel__tooltip'],
        ['#m-lsr .mi-positioning-ratio__plot', 'pointermove', 'pointermove', '#m-lsr .mi-positioning-ratio__readout'],
        ['#m-hist .mi-cockpit-drawer__chart-focus', 'mousemove', 'mousemove', '#m-hist .mi-cockpit-drawer__bar-tip'],
        ['#m-heat .mi-cockpit-drawer__heatmap', 'mousemove', 'mousemove', '#m-heat .mi-cockpit-drawer__bar-tip']
      ]
      for (const [target, , type, tooltip] of charts) {
        const node = host.querySelector(target)
        expect(node, target).not.toBeNull()
        await act(async () => {
          node!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 150 }))
        })
        expect(host.querySelector(tooltip), `${target} 悬停浮牌`).not.toBeNull()
      }
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
      if (gb === undefined) delete (elems as { getBoundingClientRect?: unknown }).getBoundingClientRect
      else Object.defineProperty(elems, 'getBoundingClientRect', gb)
    }
  })

  it('感叹号：错误态的 StateView 图标不被任何图表 svg 尺寸规则命中', async () => {
    const host = await mount({ ...HOST, ratio: { state: { state: 'unavailable' }, reload: () => undefined } })
    const icon = host.querySelector('#m-lsr .chart .state-view--error svg')
    expect(icon).not.toBeNull()
    const cssFiles = ['dogDetail.css', 'dogDetailExtra.css', '../../positioning/PositioningPanel.css', '../cockpitDrawer.css']
    const comment = /\/\*[\s\S]*?\*\//gu
    let matched: string[] = []
    for (const file of cssFiles) {
      const css = readFileSync(join(import.meta.dirname, file), 'utf8').replace(comment, ' ')
      const selectors = [...css.matchAll(/([^{}]+)\{/gu)].map((match) => match[1]!.trim())
        .flatMap((selector) => selector.split(',').map((part) => part.trim()))
        .filter((selector) => /(?<![\w.-])svg(?![\w-])/u.test(selector))
      for (const selector of selectors) {
        try {
          if (icon!.matches(selector)) matched.push(`${file}: ${selector}`)
        } catch {
          // 选择器里带了测试环境不支持的伪类：跳过（不是匹配）
        }
      }
    }
    expect(matched, '错误态图标被图表 svg 规则放大').toEqual([])
    const width = Number(icon!.getAttribute('width'))
    const height = Number(icon!.getAttribute('height'))
    if (Number.isFinite(width) && Number.isFinite(height)) {
      expect(width).toBeLessThanOrEqual(48)
      expect(height).toBeLessThanOrEqual(48)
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

describe('界面设计复核：图例唯一、十字光标、地图浮牌定位', () => {
  const cssFiles = ['dogDetail.css', 'dogDetailExtra.css', '../../positioning/PositioningPanel.css', '../cockpitDrawer.css'] as const
  const rules = (): { selector: string; body: string }[] => {
    const comment = /\/\*[\s\S]*?\*\//gu
    const out: { selector: string; body: string }[] = []
    for (const file of cssFiles) {
      const css = readFileSync(join(import.meta.dirname, file), 'utf8').replace(comment, ' ')
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
        out.push({ selector: match[1]!.trim(), body: match[2]! })
      }
    }
    return out
  }
  const parts = (selector: string): string[] => selector.split(',').map((part) => part.trim())
  const matchesSelector = (node: Element, selector: string): boolean => {
    try {
      return node.matches(selector)
    } catch {
      return false
    }
  }

  it('多空比面板只有一套图例：旧组件自带的头与三条序列各一次，详情页不再另画 .lsr-legend', async () => {
    const host = await mount()
    const panel = host.querySelector('#m-lsr')!
    expect(panel.querySelectorAll('.mi-positioning-ratio__head')).toHaveLength(1)
    expect(panel.querySelectorAll('.mi-positioning-ratio__legend')).toHaveLength(1)
    expect(panel.querySelectorAll('.mi-positioning-ratio__legend li')).toHaveLength(3)
    expect(panel.querySelector('.lsr-legend')).toBeNull()
    expect(panel.querySelectorAll('.legend')).toHaveLength(0)
    // 用户 2026-12-25：详情页紧凑形态不显示「近 7 天 · 1 小时一点」这行废话（非 compact 仍保留）。
    expect(panel.querySelector('.mi-positioning-ratio__window')).toBeNull()
    expect(panel.textContent ?? '').not.toContain('近 7 天 · 1 小时一点')
    for (const series of ['大户持仓比', '大户账户比', '全市场账户比']) {
      expect((panel.textContent ?? '').split(series), series).toHaveLength(2)
    }
  })

  it('六块图在指针所在元素（或其祖先）上都有 cursor: crosshair', async () => {
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    let host: HTMLElement
    try {
      host = await mount()
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
    const crosshair = rules().filter((rule) => /cursor\s*:\s*crosshair/iu.test(rule.body))
    const hasCrosshair = (node: Element): boolean => {
      for (let current: Element | null = node; current !== null; current = current.parentElement) {
        if (crosshair.some((rule) => parts(rule.selector).some((part) => matchesSelector(current!, part)))) return true
      }
      return false
    }
    const targets: readonly [string, string][] = [
      ['持仓/费率', '#m-oi .mi-positioning-panel__chart svg'],
      ['多空比', '#m-lsr .mi-positioning-ratio__plot svg'],
      ['成交密集带', '#m-vp .mi-positioning-footprint__plot svg'],
      ['爆仓历史柱', '#m-hist .mi-cockpit-drawer__chart-focus'],
      ['清算热力图', '#m-heat .mi-cockpit-drawer__heatmap'],
      ['清算地图', '#m-liqmap .mi-cockpit-drawer__map']
    ]
    for (const [label, selector] of targets) {
      const node = host.querySelector(selector)
      expect(node, `${label} 图元素`).not.toBeNull()
      expect(hasCrosshair(node!), `${label} 缺 cursor: crosshair`).toBe(true)
    }
  })

  it('清算地图浮牌以 .mi-cockpit-drawer__chart-box 为定位祖先，而不是外层 .chart 或整页根', async () => {
    const elems = Element.prototype
    const gb = Object.getOwnPropertyDescriptor(elems, 'getBoundingClientRect')
    Object.defineProperty(elems, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300, toJSON: () => ({}) })
    })
    try {
      const host = await mount()
      const svg = host.querySelector('#m-liqmap .mi-cockpit-drawer__map')!
      await act(async () => {
        svg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 150 }))
      })
      const tip = host.querySelector('#m-liqmap [data-map-tooltip]')
      expect(tip).not.toBeNull()
      const box = host.querySelector('#m-liqmap .mi-cockpit-drawer__chart-box')!
      expect(tip!.parentElement).toBe(box)
      const positioned = rules().filter((rule) => /position\s*:\s*(relative|absolute|fixed|sticky)/iu.test(rule.body))
      const isPositioned = (node: Element): boolean =>
        positioned.some((rule) => parts(rule.selector).some((part) => matchesSelector(node, part)))
      let holder: Element | null = tip!.parentElement
      while (holder !== null && !isPositioned(holder)) holder = holder.parentElement
      expect(holder, '浮牌的定位祖先').toBe(box)
    } finally {
      if (gb === undefined) delete (elems as { getBoundingClientRect?: unknown }).getBoundingClientRect
      else Object.defineProperty(elems, 'getBoundingClientRect', gb)
    }
  })
})

describe('戌狗详情抽屉壳：平台 Drawer（modal / full），内容与页面同一份', () => {
  it('用平台 Drawer：标题与关闭键归组件；不重复页面顶栏；支持关闭', async () => {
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
    const drawer = document.querySelector('.ant-drawer')
    expect(drawer).not.toBeNull()
    expect(document.querySelector('.side-drawer')).toBeNull()
    expect(drawer?.textContent).toContain(derivativesText['zh-CN'].cockpit.title)
    // 不把整页顶栏叠进抽屉：抽屉里没有 .top 品牌栏，但主体（.main）在同一份内容里
    expect(drawer?.querySelector('.top')).toBeNull()
    expect(drawer?.querySelectorAll('.main')).toHaveLength(1)
    expect(drawer?.querySelector('.zd-main-canvas')).not.toBeNull()
    // 标题动作槽放 BTC/ETH 切换
    expect(drawer?.querySelector('.drawer__header-actions .segmented')).not.toBeNull()
    expect(drawer?.textContent).toContain('持仓名义额与资金费率')
    const closeButton = drawer?.querySelector<HTMLButtonElement>('.drawer__header-actions > button')
    expect(closeButton).not.toBeNull()
    await act(async () => { closeButton!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('用户真机 2026-12-23：旧图撑满与容器重画', () => {
  const root = (relative: string): string => resolve(process.cwd(), relative)
  const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, ' ')
  const cssRules = (relative: string): { selectors: string[]; body: string }[] => {
    const css = stripComments(readFileSync(root(relative), 'utf8'))
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({
      selectors: match[1]!.split(',').map((part) => part.trim().replace(/\s+/gu, ' ')),
      body: match[2]!
    }))
  }
  const hasRule = (relative: string, selector: string, patterns: readonly RegExp[]): boolean =>
    cssRules(relative).some((rule) => rule.selectors.includes(selector)
      && patterns.every((pattern) => pattern.test(rule.body)))

  it('六块旧图按容器实测宽高重画（宽 600 高 300 时 svg 画布就是 600×300）', async () => {
    const proto = HTMLElement.prototype
    const wd = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
    const hd = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 600 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    try {
      const host = await mount()
      const viewBoxSize = (selector: string): readonly [number, number] => {
        const svg = host.querySelector(selector)
        expect(svg, selector).not.toBeNull()
        const parts = (svg!.getAttribute('viewBox') ?? '').split(' ').slice(2).map(Number)
        expect(parts, `${selector} 没有 viewBox`).toHaveLength(2)
        return [parts[0]!, parts[1]!]
      }
      // 清算地图、热力图、爆仓历史柱：旧组件原本固定 viewBox 720×260 / 148，需按容器实测重画
      for (const selector of [
        '#m-liqmap .mi-cockpit-drawer__map',
        '#m-heat .mi-cockpit-drawer__heatmap',
        '#m-hist .mi-cockpit-drawer__extras-chart'
      ]) {
        expect(viewBoxSize(selector), selector).toEqual([600, 300])
        expect(Number(host.querySelector(selector)!.getAttribute('height')), selector).toBe(300)
      }
      expect(Number(host.querySelector('#m-hist .mi-cockpit-drawer__extras-chart')!.getAttribute('width'))).toBe(600)
      // 持仓/费率、成交密集带、多空比：旧组件已量宽高，容器给到 600×300 就按 600×300 画
      expect(host.querySelector('#m-oi .mi-positioning-panel__chart svg')?.getAttribute('height')).toBe('300')
      expect(Number(host.querySelector('#m-vp .mi-positioning-footprint__plot svg')?.getAttribute('height'))).toBe(300)
      expect(Number(host.querySelector('#m-lsr .mi-positioning-ratio__plot svg')?.getAttribute('height'))).toBe(300)
    } finally {
      if (wd === undefined) delete (proto as { clientWidth?: unknown }).clientWidth
      else Object.defineProperty(proto, 'clientWidth', wd)
      if (hd === undefined) delete (proto as { clientHeight?: unknown }).clientHeight
      else Object.defineProperty(proto, 'clientHeight', hd)
    }
  })

  it('详情 CSS 把六块面板图区做成 flex 列并让旧图根 flex:1 铺满（图例/口径留底）', () => {
    const extra = 'capabilities/derivatives/ui/cockpit/detail/dogDetailExtra.css'
    const charts: readonly [string, string][] = [
      ['.zd-root .cockpit #m-oi .chart', '.zd-root .cockpit #m-oi .chart > .mi-positioning-panel__chart-body'],
      ['.zd-root .cockpit #m-liqmap .chart', '.zd-root .cockpit #m-liqmap .chart > .mi-cockpit-drawer__chart-box'],
      ['.zd-root .cockpit #m-heat .chart', '.zd-root .cockpit #m-heat .chart > .mi-cockpit-drawer__chart-box'],
      ['.zd-root .cockpit #m-hist .chart', '.zd-root .cockpit #m-hist .chart > .mi-cockpit-drawer__chart-box'],
      ['.zd-root .cockpit #m-lsr .chart', '.zd-root .cockpit #m-lsr .chart > .mi-positioning-ratio'],
      ['.zd-root .stage-panel #m-vp .chart', '.zd-root .stage-panel #m-vp .chart > .mi-positioning-footprint']
    ]
    for (const [container, rootSelector] of charts) {
      expect(hasRule(extra, container, [
        /display\s*:\s*flex/u, /flex-direction\s*:\s*column/u,
        /flex\s*:\s*1 1 auto/u, /min-height\s*:\s*0/u
      ]), `${container} 未做成 flex 列撑满`).toBe(true)
      expect(hasRule(extra, rootSelector, [/flex\s*:\s*1 1 auto/u, /min-height\s*:\s*0/u]), `${rootSelector} 未撑满`).toBe(true)
    }
    expect(hasRule(extra, '.zd-root .cockpit #m-heat .chart > .mi-cockpit-drawer__chart-box > .mi-cockpit-drawer__chart-focus', [
      /flex\s*:\s*1 1 auto/u, /min-height\s*:\s*0/u
    ])).toBe(true)
    expect(hasRule(extra, '.zd-root .cockpit #m-hist .chart > .mi-cockpit-drawer__chart-box > .mi-cockpit-drawer__chart-focus', [
      /flex\s*:\s*1 1 auto/u, /min-height\s*:\s*0/u
    ])).toBe(true)
  })
})

describe('用户 2026-12-23：面板标题灯统一用平台 CardStatusLight 且 tone 随数据状态', () => {
  const PANEL_IDS = ['m-oi', 'm-liqmap', 'm-heat', 'm-hist', 'm-lsr', 'm-vp', 'm-live', 'm-whale'] as const
  const tonesOf = (host: HTMLElement): Record<string, string | null> =>
    Object.fromEntries(PANEL_IDS.map((id) => {
      const head = host.querySelector(`#${id} .panel-h`)
      expect(head, `#${id} 没有面板头`).not.toBeNull()
      const light = head!.querySelector('[data-card-status-light]')
      expect(light, `#${id} 面板头没有用平台 CardStatusLight`).not.toBeNull()
      expect(head!.querySelector('.lights, .glow'), `#${id} 还留着手写标题灯`).toBeNull()
      return [id, light!.getAttribute('data-card-status-light')]
    }))

  it('正常数据下八块面板头都是 CardStatusLight 且 tone=ok', async () => {
    const host = await mount()
    expect(tonesOf(host)).toEqual({
      'm-oi': 'ok', 'm-liqmap': 'ok', 'm-heat': 'ok', 'm-hist': 'ok',
      'm-lsr': 'ok', 'm-vp': 'ok', 'm-live': 'ok', 'm-whale': 'ok'
    })
  })

  it('读失败时八块面板头都是 bad（复用 cockpitSectionTone 的口径）', async () => {
    const failedExtras: CockpitExtraProps = {
      asOf: AS_OF,
      liquidationBars: { state: 'unavailable', asOf: AS_OF, failureCode: 'test-read-failed' },
      liquidationOrders: { state: 'unavailable', asOf: AS_OF, failureCode: 'test-read-failed' },
      whale: {
        scope: 'hyperliquid-only',
        bands: { state: 'unavailable', asOf: AS_OF, failureCode: 'test-read-failed' },
        top: { state: 'unavailable', asOf: AS_OF, failureCode: 'test-read-failed' }
      },
      liquidationHeatmap: { state: 'unavailable', asOf: AS_OF, failureCode: 'test-read-failed' }
    }
    const host = await mount({
      ...HOST,
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined } as unknown as typeof POSITIONING,
      funding: { state: 'unavailable' } as unknown as typeof FUNDING,
      ratio: { state: { state: 'unavailable' }, reload: () => undefined } as unknown as typeof RATIO,
      footprint: { state: { state: 'unavailable' }, reload: () => undefined } as unknown as typeof FOOTPRINT,
      liquidation: { state: { state: 'unavailable' }, reload: () => undefined } as unknown as typeof LIQUIDATION,
      extras: failedExtras
    })
    expect(tonesOf(host)).toEqual({
      'm-oi': 'bad', 'm-liqmap': 'bad', 'm-heat': 'bad', 'm-hist': 'bad',
      'm-lsr': 'bad', 'm-vp': 'bad', 'm-live': 'bad', 'm-whale': 'bad'
    })
  })

  it('旧数据/降级取 warn，确实没有取 muted', async () => {
    const host = await mount({
      ...HOST,
      extras: {
        ...EXTRAS,
        liquidationBars: { state: 'available', asOf: AS_OF, stale: true, value: EXTRAS.liquidationBars.state === 'available' ? EXTRAS.liquidationBars.value : [] },
        liquidationHeatmap: { state: 'available', asOf: AS_OF, stale: true, value: EXTRAS.liquidationHeatmap!.state === 'available' ? EXTRAS.liquidationHeatmap!.value : { priceBands: [], bucketAt: [], cells: [] } },
        whale: {
          scope: 'hyperliquid-only',
          bands: { state: 'empty', asOf: AS_OF },
          top: { state: 'empty', asOf: AS_OF }
        }
      }
    })
    const tones = tonesOf(host)
    expect(tones['m-hist']).toBe('warn')
    expect(tones['m-heat']).toBe('warn')
    expect(tones['m-whale']).toBe('muted')
  })
})

describe('工作记录块落位与左栏滚动（2026-12-24）', () => {
  it('工作记录叠在照片下部（scene 内），照片 → 值班 → 本职 → 成交密集带 → 实时爆仓 → 巨鲸；横屏第三列不动', async () => {
    const globals = window as unknown as { platform?: unknown }
    const original = globals.platform
    globals.platform = { agentHall: { list: () => new Promise(() => undefined) } }
    try {
      const host = await mount()
      const stage = host.querySelector('.stage-panel')!
      const scene = stage.querySelector('#scene')!
      const worklog = scene.querySelector('#worklog')!
      expect(worklog, '工作记录应在照片区域内').not.toBeNull()
      expect(worklog.parentElement).toBe(scene)
      expect(scene.querySelector('.scene-tag')?.nextElementSibling).toBe(worklog)
      expect(scene.nextElementSibling?.classList.contains('dog-status')).toBe(true)
      const duty = stage.querySelector('.duty')!
      const rightLists = stage.querySelector('.right-lists')!
      const sideLists = stage.querySelector('.side-lists')!
      expect(duty.nextElementSibling).toBe(sideLists)
      expect(sideLists.nextElementSibling).toBe(rightLists)
      expect([...stage.querySelectorAll('#m-vp, #m-live, #m-whale')].map((node) => node.id))
        .toEqual(['m-vp', 'm-live', 'm-whale'])
      expect(stage.querySelector('#m-live')).not.toBeNull()
      expect(stage.querySelector('#m-whale')).not.toBeNull()
      expect(stage.querySelector('#m-vp')).not.toBeNull()
      const css = readFileSync(join(import.meta.dirname, 'dogDetailExtra.css'), 'utf8')
      expect(css).toMatch(/\.zd-root \.stage-panel\s*\{[^}]*overflow-y:\s*auto/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) \.stage-panel \.right-lists/u)
      expect(css).toMatch(/\.zd-root\.zd-land \.stage-panel \.right-lists\s*\{[^}]*position:\s*absolute/u)
      expect(css).toMatch(/\.zd-root \.zd-worklog\s*\{[^}]*position:\s*absolute/u)
      expect(css).toMatch(/\.zd-root \.zd-worklog\s*\{[^}]*bottom:\s*8px/u)
      expect(css).toMatch(/\.zd-root \.scene-tag\s*\{[^}]*bottom:\s*180px/u)
    } finally {
      globals.platform = original
    }
  })

  it('两块名单恢复 376，成交密集带回到 250 且排在名单前；首屏总高 1795 不超出左栏可视 1805', () => {
    const css = readFileSync(join(import.meta.dirname, 'dogDetailExtra.css'), 'utf8')
    const rule = /\.zd-root:not\(\.zd-land\) \.stage-panel \.right-lists #m-live,\s*\.zd-root:not\(\.zd-land\) \.stage-panel \.right-lists #m-whale\s*\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    const height = Number(/height:\s*(\d+)px/u.exec(rule)?.[1])
    const basis = Number(/flex:\s*0 0 (\d+)px/u.exec(rule)?.[1])
    expect(height).toBeGreaterThan(0)
    expect(height).toBe(basis)
    expect(height, '两块名单高度').toBe(376)
    // 左栏可视 1805（1080×1895 画布去掉 64 顶栏与 main 上下 24 内距）；工作记录绝对定位不占流高
    const total = 520 + (8 + 37) + (8 + 196) + (8 + 250) + (8 + height + 8 + height)
    expect(total, '竖版左栏总高').toBe(1795)
    expect(total, '首屏超出左栏可视区').toBeLessThanOrEqual(1805)
    expect(css).toMatch(/\.zd-root:not\(\.zd-land\) \.stage-panel #m-vp\s*\{[^}]*flex:\s*0 0 250px/u)
    expect(css).not.toMatch(/\.zd-root:not\(\.zd-land\) \.stage-panel #m-vp\s*\{[^}]*flex:\s*1 1 auto/u)
    expect(css).toMatch(/\.zd-root \.main \.right-lists \.liq-list,\s*\.zd-root \.main \.right-lists \.whale\s*\{[^}]*overflow-y:\s*auto/u)
    expect(css).toMatch(/\.zd-root \.main \.right-lists \.liq-list > \*,\s*\.zd-root \.main \.right-lists \.whale > \*\s*\{[^}]*flex:\s*0 0 auto/u)
  })
})

describe('右侧驾驶舱面板顺序（2026-12-25 v2）', () => {
  it('最近分析结论 → 持仓/费率 → 爆仓历史柱 + 多空比 → 清算地图 → 清算热力图；两档行模板按规格', async () => {
    const globals = window as unknown as { platform?: unknown }
    const original = globals.platform
    globals.platform = { agentHall: { list: () => new Promise(() => undefined), detail: () => new Promise(() => undefined) } }
    try {
      const host = await mount()
      const order = [...host.querySelectorAll('#cockpit > .panel')].map((node) => node.id)
      expect(order).toEqual(['m-latest', 'm-oi', 'm-hist', 'm-lsr', 'm-liqmap', 'm-heat'])
      const css = readFileSync(join(import.meta.dirname, 'dogDetailExtra.css'), 'utf8')
      // 竖版：结论卡 201.56px、hist/lsr 各 186.56px（各降 15），持仓 auto，下面两图吃剩余空间（两卡并排同高，竖向只腾出 15，按 1.15:1 分）
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) \.cockpit\s*\{[^}]*grid-template-rows:\s*201\.56px auto 186\.56px minmax\(0, 1\.15fr\) minmax\(0, 1fr\)/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-latest\s*\{[^}]*grid-column:\s*1 \/ -1;[^}]*grid-row:\s*1/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-oi\s*\{[^}]*grid-row:\s*2/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-hist\s*\{[^}]*grid-row:\s*3/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-lsr\s*\{[^}]*grid-row:\s*3/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-liqmap\s*\{[^}]*grid-row:\s*4/u)
      expect(css).toMatch(/\.zd-root:not\(\.zd-land\) #m-heat\s*\{[^}]*grid-row:\s*5/u)
      // 横屏：结论卡 172.04 → 持仓 300 → hist/lsr 各 157.04（各降 15）→ liqmap/heat 同行吃剩余高度
      expect(css).toMatch(/\.zd-root\.zd-land \.cockpit\s*\{[^}]*grid-template-rows:\s*172\.04px 300px 157\.04px minmax\(0, 1\.15fr\)/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-latest\s*\{[^}]*grid-column:\s*1 \/ -1;[^}]*grid-row:\s*1/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-oi\s*\{[^}]*grid-row:\s*2/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-hist\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*3/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-lsr\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*3/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-liqmap\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*4/u)
      expect(css).toMatch(/\.zd-root\.zd-land #m-heat\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*4/u)
    } finally {
      globals.platform = original
    }
  })

  it('雷达 .holo 移到灯笼一侧：两档都不被工作记录遮挡、不出场景（坐标计算）', () => {
    const css = readFileSync(join(import.meta.dirname, 'dogDetail.css'), 'utf8')
    const rule = /\.zd-root \.holo\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    const left = Number(/left:\s*([\d.]+)%/u.exec(rule)?.[1])
    const top = Number(/top:\s*([\d.]+)%/u.exec(rule)?.[1])
    const width = Number(/width:\s*([\d.]+)%/u.exec(rule)?.[1])
    expect(Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(width), '解析不到 .holo 的 left/top/width').toBe(true)
    expect(rule).toMatch(/aspect-ratio:\s*1\/1/u)
    expect(width, '雷达尺寸不变').toBe(30)
    // 场景宽：竖版 390（392 栏 − 1px 边框 × 2）、横版 380（390 栏 − 右侧 10 内距）；高 = 宽 × 4/3。
    for (const sceneWidth of [390, 380]) {
      const sceneHeight = (sceneWidth * 4) / 3
      const holoLeft = (sceneWidth * left) / 100
      const holoTop = (sceneHeight * top) / 100
      const holoHeight = (sceneWidth * width) / 100
      const worklogTop = sceneHeight - 8 - 164
      expect(holoTop + holoHeight, `${sceneWidth} 宽：雷达下沿应 ≤ 工作记录上沿 ${worklogTop.toFixed(1)}`).toBeLessThanOrEqual(worklogTop)
      expect(holoLeft + (sceneWidth * width) / 100, '雷达右缘不出场景').toBeLessThanOrEqual(sceneWidth)
      expect(holoLeft, '雷达在灯笼所在的右半区').toBeGreaterThan(sceneWidth / 2)
    }
  })

  it('爆仓历史柱卡底部不再有那行「最高/桶/区间」说明，图区是卡内最后一块并吃满余高', async () => {
    const globals = window as unknown as { platform?: unknown }
    const original = globals.platform
    globals.platform = { agentHall: { list: () => new Promise(() => undefined), detail: () => new Promise(() => undefined) } }
    try {
      const host = await mount()
      const panel = host.querySelector('#m-hist')!
      expect(panel.querySelector('.note'), '爆仓历史柱底部说明应已删除').toBeNull()
      const text = panel.textContent ?? ''
      expect(text).not.toContain('最高')
      expect(text).not.toContain('→')
      expect(panel.lastElementChild?.className).toContain('chart')
    } finally {
      globals.platform = original
    }
  })
})
