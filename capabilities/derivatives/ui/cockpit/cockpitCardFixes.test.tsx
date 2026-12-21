// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { resolveStateViewText } from '@platform/ui/components/state'

import type { DashboardPositioningViewState, PositioningCells } from '@capabilities/derivatives/ui'
import type { PositioningCellState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardLiquidationState } from '@capabilities/derivatives/ui'
import { CockpitCardSlot, derivativesText, projectPositioningCells } from '@capabilities/derivatives/ui'
import { COCKPIT_CHART_LAYOUT } from '@capabilities/derivatives/ui'
import type { LongShortRatioResult } from '@capabilities/derivatives/ui'
import { ratioDomainOf, ratioPlot, type RatioBox } from '@capabilities/derivatives/ui'

const artworkRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-v13-artwork.svg'), 'utf8')

/**
 * 2026-12-09 卡面三条坏点的守卫：**走真实挂载路径**（宿主 → `CockpitCardSlot` → 美术层），
 * 夹具只喂数据、不塞 labels——守卫自己塞标签就是假绿（第三次「文字全丢」的教训）。
 *
 * 三条判据：
 * 1. 「未接」每块只出现一次，位置在指针正下方（中表在读数窗内一行），副行藏起来；
 * 2. 卡头 OBS 行三段独立拼接：时刻 · 币种+现价 · 24h；
 * 3. 多空比图的 y 轴与页面那张图**同一个域**，参考线落在同一条 1.0/3.09/5.51 上。
 */
const CARD = derivativesText['zh-CN'].cockpit
const STATE = {
  loading: resolveStateViewText('zh-CN', 'ui.state.loading'),
  error: resolveStateViewText('zh-CN', 'ui.state.error'),
  empty: resolveStateViewText('zh-CN', 'ui.state.empty')
} as const

const at = (hoursAgo: number): string => new Date(Date.UTC(2026, 11, 9, 8, 0) - hoursAgo * 3_600_000).toISOString()

const notional = Array.from({ length: 97 }, (_, index) => ({
  observedAt: new Date(Date.parse('2026-12-08T00:00:00.000Z') + index * 3_600_000).toISOString(),
  notionalUsd: index === 0 ? 5.28e9 : 5.34e9
}))

const positioning: DashboardPositioningViewState = {
  state: 'available',
  window: '7d',
  btc: notional,
  eth: notional,
  pointAt: '2026-12-09T08:00:00.000Z',
  hints: [],
  hiddenHits: 0,
  signal: { state: 'hidden' },
  onReload: () => undefined
}

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.000082, paymentDirection: 'long-pays-short' as never }],
  eth: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.000042, paymentDirection: 'long-pays-short' as never }]
}

const liquidation: { state: DashboardLiquidationState; reload: () => void } = {
  state: {
    state: 'available',
    result: {
      state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
      lastPrice: 45_900, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
      levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }]
    }
  } as DashboardLiquidationState,
  reload: () => undefined
}

/** 7 天、每小时一点的三条比：范围 1.6–5.4，真实数据那个量级。 */
function ratioResult(): Extract<LongShortRatioResult, { state: 'available' }> {
  const points = (base: number, swing: number) => Array.from({ length: 168 }, (_, index) => ({
    observedAt: at(168 - index),
    ratio: base + swing * (0.5 + 0.5 * Math.sin(index / 9))
  }))
  return {
    state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
    barMs: 3_600_000, windowMs: 604_800_000,
    points: {
      topPositions: points(1.6, 0.5),
      topAccounts: points(1.9, 3.5),
      allAccounts: points(1.7, 2.8)
    }
  }
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(props: Readonly<{
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  liquidation?: { state: DashboardLiquidationState; reload: () => void }
  ratio?: Extract<LongShortRatioResult, { state: 'available' }>
  ratioState?: 'loading' | 'empty' | 'unavailable'
  ratioCell?: PositioningCellState
  liquidationCell?: PositioningCellState
  /** 实时现价（宿主从行情快照读好交进来）；不给就按夹具里那份清算快照的价，只为让老用例数字不变。 */
  quote?: { price: number }
  cells?: PositioningCells
  onOpen?: () => void
}> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  // 夹具里的现价：显式给的优先；否则取清算夹具那条 `lastPrice`（只为让老用例的期望数字不变）。
  const liquidationPrice = props.liquidation?.state.state === 'available'
    ? (props.liquidation.state.result as { lastPrice?: number }).lastPrice
    : undefined
  const quotePrice = props.quote?.price ?? liquidationPrice
  function Host(): React.JSX.Element {
    const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
    return createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CockpitCardSlot, {
asset,
onAssetChange: setAsset,
now: () => new Date('2026-12-09T08:00:00.000Z'),
...(props.positioning === undefined ? {} : { positioning: props.positioning }),
...(props.funding === undefined ? {} : { funding: props.funding }),
...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
...(props.ratioState === undefined
  ? (props.ratio === undefined ? {} : { ratio: { state: { state: 'available', result: props.ratio }, reload: () => undefined } })
  : { ratio: { state: { state: props.ratioState }, reload: () => undefined } }),
...(props.ratioCell === undefined ? {} : { ratioCell: props.ratioCell }),
...(props.liquidationCell === undefined ? {} : { liquidationCell: props.liquidationCell }),
...(quotePrice === undefined ? {} : { quote: { price: quotePrice } }),
...(props.cells === undefined ? {} : { cells: props.cells }),
...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })
})
    })
  }
  await act(async () => { root.render(createElement(Host)) })
  return host
}

const shown = (host: HTMLElement, id: string): string => (host.querySelector(`#${id}`)?.textContent ?? '').trim()
const hidden = (host: HTMLElement, id: string): boolean =>
  (host.querySelector<SVGTextElement>(`#${id}`)?.style.display ?? '') === 'none'

/**
 * 这一个节点在屏幕上还看得见吗：自己或**任何一层祖先**被写成 `display:none` / `display="none"`，
 * 读者看到的就是没有。只查节点自己的 style 会漏掉「把整组藏了」那一种——色带就常被这么藏。
 */
function visible(node: Element | null | undefined): boolean {
  let current: Element | null = node ?? null
  while (current !== null) {
    const style = (current as unknown as { style?: { display?: string } }).style
    if (style?.display === 'none' || current.getAttribute('display') === 'none') return false
    current = current.parentElement
  }
  return true
}

describe('未接：每块只出现一次，副行藏起来（不再压盘心、不再重复）', () => {
  it('三块读数各一个「未接」，lv2 / rv2 / mv2 都不显示', async () => {
    const host = await mount({
      positioning: { ...positioning, btc: [], eth: [] },
      funding: { state: 'unavailable', failureCode: 'x' } as never,
      ratio: undefined
    })
    expect(shown(host, 'lv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'lv2'), '左表重复了第二个「未接」').toBe(true)
    expect(shown(host, 'rv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'rv2'), '右表重复了第二个「未接」').toBe(true)
    expect(shown(host, 'mv1')).toBe(CARD.notConnected)
    expect(hidden(host, 'mv2'), '中表读数窗重复了两行').toBe(true)
    // 指针读到「未接」时是藏起来的，不是停在 0 度。
    expect(host.querySelector<SVGGElement>('#c_needleG')?.style.display).toBe('none')
  })

  /**
   * 色带是表盘的一部分，未接**只藏针与第二行读数**（2026-12-09 真机报「中表只剩环和刻度」）。
   * 这条守卫盯住「谁把色带一起藏了」：把那段宽弧或两条青弧写成 `display:none`，这里立刻红。
   */
  /**
   * 持仓读数必须是「存量 + 24h 变化」两段（用户 2026-12-09：只有一个数判不出增减）。
   * 缺变化时该位写「未接」，不许退化成只有存量、也不许写 0。
   */
  it('持仓读数是 $x.xxB + 24h ±x.xx%；缺变化时写未接，不写 0', async () => {
    const withChange = await mount({ positioning })
    expect(shown(withChange, 'rv1')).toMatch(/^\$[\d.]+B$/)
    expect(shown(withChange, 'rv2')).toMatch(/^24h [+−][\d.]+%$/)
    // 只有存量、没有变化：副行写「未接」，不是空、不是 0。
    // 序列短于一天（不足 96 格回看）且源侧没给变化 → 读不出 24h 变化，只能写「未接」。
    const noChange = await mount({
      positioning: { ...positioning, changeBtc: undefined, btc: positioning.btc.slice(-10) } as never
    })
    expect(shown(noChange, 'rv2')).toBe(CARD.notConnected)
    expect(shown(noChange, 'rv2')).not.toMatch(/0\.00%/)
  })

  it('未接不藏色带：中表那条宽红弧、两条青弧、刻度都还在', async () => {
    const host = await mount({
      positioning: { ...positioning, btc: [], eth: [] },
      funding: { state: 'unavailable', failureCode: 'x' } as never
    })
    const band = [...host.querySelectorAll<SVGPathElement>('#c_ticks path')]
      .find((path) => path.getAttribute('stroke-width') === '26')
    expect(band, '中表那条宽色带不见了').toBeDefined()
    expect(band!.getAttribute('stroke')).toBe('#ff4d5e')
    expect(visible(band), '未接时把色带（或它所在的那一组）藏了').toBe(true)
    for (const id of ['c_cyanarc', 'c_cyanarc2', 'c_outerRing', 'c_ringG']) {
      const node = host.querySelector<SVGElement>(`#${id}`)
      expect(node, `中表的 ${id} 不见了`).not.toBeNull()
      expect(visible(node), `未接时把 ${id}（或它的祖先）藏了`).toBe(true)
    }
  })

  it('有数据时副行回来（藏是缺数据时的形态，不是永久删掉）', async () => {
    const host = await mount({ positioning, funding, liquidation })
    expect(hidden(host, 'mv2')).toBe(false)
    expect(hidden(host, 'lv2')).toBe(false)
    expect(hidden(host, 'rv2')).toBe(false)
    expect(shown(host, 'mv2')).toMatch(/^\+/)
    // 右表副行＝**持仓的 24h 变化**（ΔOI，带正负号）：只有存量数读不出「在加还是在减」。
    expect(shown(host, 'rv2')).toMatch(/^24h [+−][\d.]+%$/)
  })
})

describe('「还在读」不许显示成「未接」（没有 / 拿不到 / 还在读三分）', () => {
  it('费率还在读：格子写「正在读」，不是「未接」', async () => {
    const host = await mount({ funding: { state: 'loading' } })
    expect(host.querySelector('#fundVal')?.textContent).toBe(STATE.loading)
    expect(host.querySelector('#fundVal')?.textContent).not.toBe(CARD.notConnected)
  })

  it('清算正在回落现取：中表那格写「正在取清算」，不是「未接」', async () => {
    const host = await mount({ liquidation: { state: { state: 'loading' }, reload: () => undefined } })
    expect(host.querySelector('#mv1')?.textContent).toBe(CARD.liquidationLoading)
    expect(host.querySelector('#mv1')?.textContent).not.toBe(CARD.notConnected)
  })

  it('整卡加载中：左右表、多空比、OBS 写平台正在加载词、中表写「正在取清算」，不出现读取失败与未接', async () => {
    // 走产品真实路径的 cell 投影：源状态表还在读时 decideCellRead 返回 source-unknown，
    // 这里必须不再把两格压成 unreadable，卡面才能按 hook 的 loading 状态写「正在读」。
    const sourceUnknown = { kind: 'source-unknown', sourceId: 'binance-futures-positioning' } as never
    const cells = projectPositioningCells({
      configured: true,
      decisions: { oi: sourceUnknown, funding: sourceUnknown },
      positioning: { state: 'loading' },
      funding: { state: 'loading' }
    })
    const host = await mount({
      positioning: { state: 'loading' },
      funding: { state: 'loading' },
      ratioState: 'loading',
      liquidation: { state: { state: 'loading' }, reload: () => undefined },
      cells
    })
    expect(host.textContent).not.toContain(STATE.error)
    expect(host.textContent).not.toContain(CARD.notConnected)
    expect(shown(host, 'lv1')).toBe(STATE.loading)
    expect(shown(host, 'rv1')).toBe(STATE.loading)
    expect(hidden(host, 'lv2')).toBe(true)
    expect(hidden(host, 'rv2')).toBe(true)
    expect(shown(host, 'mv1')).toBe(CARD.liquidationLoading)
    expect(hidden(host, 'mv2')).toBe(true)
    expect(shown(host, 'fundVal')).toBe(STATE.loading)
    expect(host.querySelector('#rleg')?.textContent).toContain(STATE.loading)
    expect(host.querySelector('#obsLine')?.textContent).toBe(STATE.loading)
    expect(host.querySelector('[data-cockpit-funding-state]')?.getAttribute('data-cockpit-funding-state')).toBe('loading')
    expect(host.querySelector('[data-cockpit-ratio-state]')?.getAttribute('data-cockpit-ratio-state')).toBe('loading')
    // 状态词用次要样式，不沿用数值色；多空比整条图例只写一个状态词。
    expect(host.querySelector('#fundVal')?.getAttribute('class')).toBe('ck-mono ck-muted')
    expect(host.querySelector('#lv1')?.getAttribute('class')).toBe('ck-mono ck-muted')
    expect(host.querySelector('#rv1')?.getAttribute('class')).toBe('ck-mono ck-muted')
    expect(host.querySelector('#mv1')?.getAttribute('class')).toBe('ck-mono ck-muted')
    const legend = host.querySelector('#rleg')
    expect(legend?.querySelectorAll('tspan').length).toBe(1)
    expect(legend?.textContent?.trim()).toBe(STATE.loading)
  })

  it('整卡读不到：各槽位写平台读取失败词，不出现「未接」', async () => {
    const host = await mount({
      positioning: { state: 'unavailable', cause: 'query-failed', onReload: () => undefined } as never,
      funding: { state: 'unavailable' },
      ratioState: 'unavailable',
      liquidation: { state: { state: 'unavailable' }, reload: () => undefined },
      cells: { oi: 'unreadable', funding: 'unreadable', reasons: {} }
    })
    expect(host.textContent).toContain(STATE.error)
    expect(host.textContent).not.toContain(CARD.notConnected)
    expect(shown(host, 'fundVal')).toBe(STATE.error)
    expect(shown(host, 'lv1')).toBe(STATE.error)
    expect(shown(host, 'rv1')).toBe(STATE.error)
    expect(shown(host, 'mv1')).toBe(STATE.error)
    expect(host.querySelector('#rleg')?.textContent).toContain(STATE.error)
    expect(host.querySelector('#obsLine')?.textContent).toBe(STATE.error)
    for (const id of ['fundVal', 'lv1', 'rv1', 'mv1']) {
      const className = host.querySelector(`#${id}`)?.getAttribute('class') ?? ''
      expect(className, `${id} 状态词不应染数值色`).toContain('ck-muted')
      expect(className).not.toMatch(/ck-fill-(?:green|red)|ck-strong/u)
    }
    const legend = host.querySelector('#rleg')
    expect(legend?.querySelectorAll('tspan').length).toBe(1)
    expect(legend?.querySelector('tspan')?.getAttribute('class')).toBe('ck-muted')
  })

  it('整卡确实为空：各槽位写平台空态词，不出现「未接」与读取失败', async () => {
    const host = await mount({
      positioning: { state: 'empty', onReload: () => undefined } as never,
      funding: { state: 'empty' },
      ratioState: 'empty',
      liquidation: { state: { state: 'empty' }, reload: () => undefined },
      cells: { oi: 'available', funding: 'available', reasons: {} }
    })
    expect(shown(host, 'lv1')).toBe(STATE.empty)
    expect(shown(host, 'rv1')).toBe(STATE.empty)
    expect(shown(host, 'fundVal')).toBe(STATE.empty)
    expect(shown(host, 'mv1')).toBe(STATE.empty)
    expect(host.querySelector('#rleg')?.textContent?.trim()).toBe(STATE.empty)
    expect(host.querySelector('#obsLine')?.textContent).toBe(STATE.empty)
    expect(host.textContent).not.toContain(CARD.notConnected)
    expect(host.textContent).not.toContain(STATE.error)
    const legend = host.querySelector('#rleg')
    expect(legend?.querySelectorAll('tspan').length).toBe(1)
    expect(legend?.querySelector('tspan')?.getAttribute('class')).toBe('ck-muted')
  })

  it('多空比 / 清算层有行状态时先写「没配置」「未启用」，不因 hook loading 变成加载词', async () => {
    for (const [cell, expected] of [['missing', CARD.cellMissing], ['disabled', CARD.cellDisabled]] as const) {
      const host = await mount({
        ratioState: 'loading',
        liquidation: { state: { state: 'loading' }, reload: () => undefined },
        ratioCell: cell,
        liquidationCell: cell
      })
      expect(host.querySelector('#rleg')?.textContent?.trim()).toBe(expected)
      expect(shown(host, 'mv1')).toBe(expected)
    }
  })

  it('整卡没配置 / 未启用：六个槽位都写短词，不因 hook loading 变加载词', async () => {
    for (const [cell, expected] of [['missing', CARD.cellMissing], ['disabled', CARD.cellDisabled]] as const) {
      const host = await mount({
        positioning: { state: 'loading' },
        funding: { state: 'loading' },
        ratioState: 'loading',
        liquidation: { state: { state: 'loading' }, reload: () => undefined },
        cells: { oi: cell, funding: cell, reasons: {} },
        ratioCell: cell,
        liquidationCell: cell
      })
      expect(shown(host, 'lv1')).toBe(expected)
      expect(shown(host, 'rv1')).toBe(expected)
      expect(shown(host, 'mv1')).toBe(expected)
      expect(shown(host, 'fundVal')).toBe(expected)
      expect(host.querySelector('#rleg')?.textContent?.trim()).toBe(expected)
      expect(host.querySelector('#obsLine')?.textContent).toBe(expected)
    }
  })
})

describe('两格的三种「不读」各说各的词（没配置 / 未启用 / 没读到，都不是「未接」）', () => {
  const cellsWith = (state: 'missing' | 'disabled' | 'unreadable'): PositioningCells => ({
    oi: state,
    funding: state,
    reasons: {}
  })
  const availableFunding = { state: 'available', btc: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.0001 }], eth: [] } as never

  it('没配置 → 写「没配置」', async () => {
    const host = await mount({ funding: availableFunding, cells: cellsWith('missing') })
    expect(host.querySelector('#fundVal')?.textContent).toBe(CARD.cellMissing)
    expect(host.querySelector('#fundVal')?.textContent).not.toBe(CARD.notConnected)
  })

  it('未启用 → 写「未启用」', async () => {
    const host = await mount({ funding: availableFunding, cells: cellsWith('disabled') })
    expect(host.querySelector('#fundVal')?.textContent).toBe(CARD.cellDisabled)
    expect(host.querySelector('#fundVal')?.textContent).not.toBe(CARD.notConnected)
  })

  it('没读到 → 写「没读到」', async () => {
    const host = await mount({ funding: availableFunding, cells: cellsWith('unreadable') })
    expect(host.querySelector('#fundVal')?.textContent).toBe(STATE.error)
    expect(host.querySelector('#fundVal')?.textContent).not.toBe(CARD.notConnected)
  })
})

describe('中表能出数：密档清算地图', () => {
  /**
   * 真机 2026-12-09：库里 183 档、档距 ~58，中表却写「未接」、价位尺只剩现价旗。
   * 根因在「并带」那一步（见 contracts/cockpitRisk.test.ts）。这里守住卡面这一侧：
   * 同一份密档数据进来，中表两读数与三面旗都要有。
   */
  it('183 档密档：中表两读数写出来，价位尺三面旗', async () => {
    const dense = Array.from({ length: 183 }, (_, index) => ({
      price: 41_454 + index * 58,
      notionalUsd: 1e6 * (1 + (index % 7))
    }))
    const host = await mount({
      positioning,
      liquidation: {
        state: {
          state: 'available',
          result: {
            state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
            lastPrice: 47_480, rangeLow: 41_396, rangeHigh: 52_829,
            notionalUnit: 'usd', estimated: true, levels: dense
          }
        } as DashboardLiquidationState,
        reload: () => undefined
      }
    })
    expect(shown(host, 'mv1'), '中表上方读数还是未接').toMatch(/^−\d/)
    expect(shown(host, 'mv2')).toMatch(/^\+\d/)
    expect(hidden(host, 'mv2')).toBe(false)
    // 价位尺：现价 + 清算带近侧边 + 头顶那道墙，三面旗都在。
    const flags = [...host.querySelectorAll('#bandB circle')].length
    expect(flags, '价位尺只剩现价旗').toBeGreaterThanOrEqual(3)
  })
})

describe('一段数据坏了不拖死整卡', () => {
  /**
   * 真机 2026-12-09：整卡停回冻结样例值，多空比与价位尺一起没了——一次写值被掀翻就是这个形状。
   * 判据：让「画三条线」那一步拿到坏数据，文字与价位尺**照常写**，坏掉的只有那一步，
   * 而且步骤名留在 `data-cockpit-apply-failed` 上（排障用，不上屏）。
   */
  it('多空比那一步抛错：读数与价位尺照常写，只记下坏掉的那一步', async () => {
    const { renderCockpitCard } = await import('@capabilities/derivatives/ui')
    const { cockpitRenderFromView, cockpitCardView } = await import('@capabilities/derivatives/ui')
    const artwork = artworkRaw
    const root = document.createElement('div')
    root.innerHTML = artwork
    document.body.append(root)

    const view = cockpitCardView({
      asset: 'btc',
      notionalSeries: notional,
      fundingSeries: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.004341, paymentDirection: 'long-pays-short' as never }],
      quote: { price: 45_900 },
      liquidation: { state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc', lastPrice: 45_900,
        rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true, levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }] } as never
    } as never)
    const broken = { ...cockpitRenderFromView(view, { ...CARD, stateLoading: STATE.loading, stateError: STATE.error, stateEmpty: STATE.empty }, (instant: string) => instant),
      rightSeries: 'broken' } as never

    const failed = renderCockpitCard(root, broken)
    // 卡面曲线现在是持仓名义额；这一步坏掉只记名，不带走别的读数。
    expect(failed).toContain('oi-curve')
    // 文字没被那一步带走：费率与读数都写进去了（不是美术层的样例值）。
    expect(root.querySelector('#fundVal')?.textContent).toBe('+0.004341%')
    expect(root.querySelector('#rv1')?.textContent ?? '', '右表读数没写进去').toMatch(/^\$/)
    // 价位尺也照常画（现价那面旗在）。
    expect(root.querySelector('#bandB')?.children.length ?? 0).toBeGreaterThan(0)
  })
})

describe('卡头 OBS 行：时刻 · 币种+现价 · 24h 三段独立拼接', () => {
  it('三段齐：OBS 时刻 · BTCUSDT 现价 · 24h 涨跌', async () => {
    const host = await mount({ positioning, funding, liquidation })
    const obs = shown(host, 'obsLine')
    expect(obs).toContain('OBS ')
    expect(obs).toContain('BTCUSDT 45,900')
    expect(obs).toContain('24h +1.1%')
    expect(obs.split(' · ')).toHaveLength(3)
  })

  it('缺现价（清算层没读）就只省现价那段，不整行退化', async () => {
    const host = await mount({ positioning, funding })
    const obs = shown(host, 'obsLine')
    expect(obs).toContain('OBS ')
    expect(obs).toContain('24h +1.1%')
    expect(obs).not.toContain('BTCUSDT')
    expect(obs.split(' · ')).toHaveLength(2)
  })

  it('一段都没有才写一次「未接」', async () => {
    const empty: DashboardPositioningViewState = {
      state: 'available', window: '7d', btc: [], eth: [], hints: [], hiddenHits: 0,
      signal: { state: 'hidden' }, onReload: () => undefined
    }
    const host = await mount({ positioning: empty })
    expect(shown(host, 'obsLine')).toBe(CARD.notConnected)
  })
})

describe('卡面绘图区：持仓走势图（曲线 / 时间刻度 / 图名）与价位尺分区', () => {
  /**
   * 卡面曲线换成**持仓名义额**（用户 2026-12-09 三次要求：不要多空比三条线）。
   * 判据：绘图区有持仓曲线与面积、没有比值线；三个多空比数字仍在。
   */
  /**
   * 走势图的横轴必须是**时间**（用户 2026-12-09：图下标的是 49,000/49,500 那套价位，属价位尺）。
   * 判据：时间刻度含冒号或日期分隔符，且不出现纯数字价位。
   */
  /**
   * 走势图 x 轴：只标首末两个时刻、格式 `12-08 20:49`（去年份与时区），图下有一行图名。
   * 用户 2026-12-09：三个长标签 `2026-12-08 20:49 GMT+8` 叠在一起看不清。
   */
  it('走势图：两个短时间刻度 + 图名，且不含 GMT 与年份', async () => {
    const host = await mount({ positioning })
    const marks = [...host.querySelectorAll('[data-cockpit-oi-time]')].map((node) => node.textContent ?? '')
    expect(marks).toHaveLength(2)
    for (const mark of marks) {
      expect(mark).not.toContain('GMT')
      expect(mark, `还带着年份：${mark}`).not.toMatch(/20\d{2}-/)
      expect(mark).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/)
    }
    expect(host.querySelector('[data-cockpit-oi-title]')?.textContent).toBe('持仓走势图')
  })

  it('卡面画的是持仓曲线，多空比只留三个数', async () => {
    const host = await mount({ positioning })
    expect(host.querySelector('[data-cockpit-oi-curve]'), '卡面没有持仓曲线').not.toBeNull()
    expect(host.querySelector('[data-cockpit-oi-area]'), '没有面积填充').not.toBeNull()
  })

  it('入口是标题旁的一颗 icon 按钮；整块大按钮已删', async () => {
    const host = await mount({ onOpen: () => undefined })
    const entry = host.querySelector<HTMLButtonElement>('.mi-cockpit-card__open button')
    expect(entry, '卡头没有那颗 icon 按钮').not.toBeNull()
    expect(entry!.getAttribute('aria-label')).toBe(CARD.openAria)
    expect(entry!.getAttribute('type')).toBe('button')
    // 反向断言：整块大按钮不许回来。
    expect(host.querySelector('.mi-cockpit-card__entry'), '整块大按钮又回来了').toBeNull()
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    expect(css).not.toContain('.mi-cockpit-card__entry')
  })

  /**
   * 中表读数窗（用户 2026-12-10：「未接 + +2746.05%」并存）。走真实挂载路径：
   * 有数时窗里不许出现「未接」；缺一条时窗里只有「未接」、另一行整行藏起来。
   */
  it('有数：读数窗两条百分比，不含「未接」', async () => {
    const host = await mount({
      positioning,
      quote: { price: 45_900 },
      liquidation: {
        state: {
          state: 'available',
          result: {
            state: 'available', asOf: '2026-12-09T20:00:00.000Z', asset: 'btc',
            lastPrice: 45_900, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
            levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }]
          }
        } as DashboardLiquidationState,
        reload: () => undefined
      }
    })
    expect(shown(host, 'mv1')).toMatch(/^−\d+\.\d{2}%$/)
    expect(shown(host, 'mv2')).toMatch(/^\+\d+\.\d{2}%$/)
    expect(shown(host, 'mv1')).not.toContain('未接')
    expect(shown(host, 'mv2')).not.toContain('未接')
    expect(hidden(host, 'mv2')).toBe(false)
  })

  it('缺一条：窗里只有「未接」，第二行藏起来', async () => {
    const host = await mount({
      positioning,
      quote: { price: 45_900 },
      liquidation: {
        state: {
          state: 'available',
          result: {
            state: 'available', asOf: '2026-12-09T20:00:00.000Z', asset: 'btc',
            lastPrice: 45_900, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
            // 只有下方一条带：上方没有墙。
            levels: [{ price: 45_500, notionalUsd: 8e8 }]
          }
        } as DashboardLiquidationState,
        reload: () => undefined
      }
    })
    // 第一行写未接；第二行整行藏起来（美术层自带的那句示例值留在 DOM 里但不可见）。
    expect(shown(host, 'mv1')).toBe(CARD.notConnected)
    expect(shown(host, 'mv1')).not.toMatch(/[−+]\d/)
    expect(hidden(host, 'mv2'), '缺一条时第二行还露着').toBe(true)
  })

  /**
   * 可解释（用户 2026-12-11）：每个上屏数值都要能回答「取哪个字段、什么算式、什么时点」。
   * 卡面根节点带一份 `data-cockpit-trace`：读者看不到，排障与验收用得上；没有它这个数不许上屏。
   */
  it('卡面带取数出处：字段 + 算式 + 时点', async () => {
    const host = await mount({ positioning })
    const card = host.querySelector('.mi-cockpit-card')!
    const raw = card.getAttribute('data-cockpit-trace')
    expect(raw, '卡面没有 data-cockpit-trace').not.toBeNull()
    const trace = JSON.parse(raw!) as { asOf?: string; values: Record<string, { field: string; formula: string }> }
    expect(trace.asOf, '追溯里没有时点').toBeTruthy()
    for (const slot of ['obsPrice', 'mv1', 'mv2', 'rv1', 'fundVal', 'ratios', 'rail', 'oiCurve']) {
      expect(trace.values[slot], `${slot} 没有出处`).toBeTruthy()
      expect(trace.values[slot]!.field.length).toBeGreaterThan(0)
      expect(trace.values[slot]!.formula.length).toBeGreaterThan(0)
    }
  })

  /**
   * 左表刻度数字必须跟着量程走（用户 2026-12-12：读数 −2.22%，刻度还印着 ±1.5）。
   * 美术层那三个数字有 id（lftMin/lftMid/lftMax），写值按这次的量程重写。
   */
  it('左表量程自适应：刻度写 −3 / 0 / +3，针不落端点', async () => {
    const host = await mount({
      positioning: {
        state: 'available', window: '7d', btc: notional, eth: notional,
        pointAt: '2026-12-09T08:00:00.000Z',
        changeBtc: { h24Pct: -2.22 }, changeEth: { h24Pct: -2.22 },
        hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
      } as never
    })
    const art = host.querySelector('.mi-cockpit-card__artwork')!
    expect(art.querySelector('#lftMin')?.textContent).toBe('−3')
    expect(art.querySelector('#lftMid')?.textContent).toBe('0')
    expect(art.querySelector('#lftMax')?.textContent).toBe('+3')
    const rotate = art.querySelector('#f_rot')?.getAttribute('transform') ?? ''
    const angle = Number(rotate.match(/rotate\((-?[\d.]+)\)/)?.[1])
    expect(angle).toBeCloseTo(-66.6, 0)
    expect(Math.abs(angle)).toBeLessThan(90)
  })

  /**
   * 卡面现价＝行情快照那份（用户 2026-12-09：卡面 49,214 是清算快照的价，上面子鼠卡是实时的 50,649.9）。
   * 走真实挂载路径，两份价**故意给成不一致**：谁赢由断言说。
   */
  it('现价用行情快照：两份价不一致时行情赢，清算那份不许露出来', async () => {
    const host = await mount({
      positioning,
      quote: { price: 50_649.9 },
      liquidation: {
        state: {
          state: 'available',
          result: {
            state: 'available', asOf: '2026-12-09T20:00:00.000Z', asset: 'btc',
            lastPrice: 49_214, rangeLow: 47_000, rangeHigh: 51_000, notionalUnit: 'usd', estimated: true,
            levels: [{ price: 49_900, notionalUsd: 8e8 }, { price: 51_200, notionalUsd: 6e8 }]
          }
        } as DashboardLiquidationState,
        reload: () => undefined
      }
    })
    const obs = shown(host, 'obsLine')
    expect(obs).toContain('BTCUSDT 50,650')
    expect(obs, '清算快照那个旧价又冒出来了').not.toContain('49,214')
    // 价位尺的现价旗也是行情那份。
    const railTexts = [...host.querySelectorAll('#bandB text')].map((node) => node.textContent ?? '')
    expect(railTexts).toContain('50,650')
    expect(railTexts).not.toContain('49,214')
  })

  /**
   * 多空比三个数现在全是「未接」（用户 2026-12-09）。屏上仍只写未接，但**真实状态**必须可读：
   * `absent`（宿主没给这份源）/ `loading` / `available` / `empty` / `unavailable:<code>`。
   * 读不到究竟是「没数据」还是「读失败」，靠这一个属性，不靠猜。
   */
  it('多空比那段的真实状态写进 data-cockpit-ratio-state', async () => {
    const without = await mount({ positioning })
    expect(without.querySelector('.mi-cockpit-card-slot')?.getAttribute('data-cockpit-ratio-state')).toBe('absent')
    const withRatio = await mount({ positioning, ratio: ratioResult() })
    expect(withRatio.querySelector('.mi-cockpit-card-slot')?.getAttribute('data-cockpit-ratio-state')).toBe('available')
  })

  /**
   * 走势图三块不许互相压（用户 2026-12-09 真机：图名「持仓走势图」被价位尺的金属轨压住一半、
   * `48,409` 旗标又压在图名上、时间刻度与旗标挤在同一行）。
   *
   * 判据全部量**挂载后的 SVG 属性**，不读画图代码里的常量：
   * - 面积 path 的底边 y（绘图区下沿）；
   * - 图名 / 时间刻度的 `y` 基线（字号见 CSS：图名 8、时间刻度 7，只用于把基线换算成矩形）；
   * - `#bandB` 里旗标矩形的 `y/height`（价位尺顶）与刻度数字的 `y`（价位尺底）。
   *
   * 自下而上顺序：走势图 → 图名（距图 4）→ 时间刻度（图名下一行）→ 价位尺（离时间刻度 ≥16）。
   */
  it('走势图 / 图名 / 时间刻度 / 价位尺：四段互不相交', async () => {
    const host = await mount({ positioning, liquidation })
    const art = host.querySelector('.mi-cockpit-card__artwork')
    expect(art, '美术层没挂上').not.toBeNull()

    // 绘图区下沿＝面积 path 最后一个 `L x y`（`… L x0 y1 L x1 y1 Z` 收口的那条基线）。
    const area = art!.querySelector('[data-cockpit-oi-area]')
    expect(area, '没有持仓面积').not.toBeNull()
    const areaY = [...(area!.getAttribute('d') ?? '').matchAll(/L([\d.]+) ([\d.]+)/g)].map((match) => Number(match[2]))
    const plotBottom = areaY.at(-1)!
    expect(Number.isFinite(plotBottom), '面积底边读不出 y').toBe(true)

    // 图名：基线 247 一档时矩形约 −6…+2（8px 字）。
    const titleY = Number(art!.querySelector('[data-cockpit-oi-title]')?.getAttribute('y'))
    const title = { top: titleY - 6, bottom: titleY + 2 }
    expect(Number.isFinite(titleY), '图名不在图下（没有 data-cockpit-oi-title）').toBe(true)

    // 时间刻度：两枚，基线同上换算（7px 字）。
    const times = [...art!.querySelectorAll('[data-cockpit-oi-time]')].map((node) => Number(node.getAttribute('y')))
    expect(times, '时间刻度不是两枚').toHaveLength(2)
    const time = { top: Math.min(...times) - 5, bottom: Math.max(...times) + 2 }

    // 价位尺：顶＝旗标/轨道矩形的最高 y，底＝刻度数字的最大 y + 2。
    const railBoxes = [...art!.querySelectorAll('#bandB rect')].map((node) => ({
      top: Number(node.getAttribute('y')),
      bottom: Number(node.getAttribute('y')) + Number(node.getAttribute('height'))
    }))
    expect(railBoxes.length, '价位尺没画（没有轨道与旗标矩形）').toBeGreaterThan(0)
    const railTop = Math.min(...railBoxes.map((box) => box.top))
    const railBottom = Math.max(
      ...[...art!.querySelectorAll('#bandB text')].map((node) => Number(node.getAttribute('y')) + 2)
    )

    // 1) 图名在图下 4 起；2) 时间刻度在图名下一行；3) 价位尺离时间刻度 ≥16。
    expect(title.top - plotBottom, `图名压住了图（图底 ${plotBottom}、图名顶 ${title.top}）`).toBeGreaterThanOrEqual(4)
    expect(time.top - title.bottom, `时间刻度没在图名下一行（图名底 ${title.bottom}、刻度顶 ${time.top}）`).toBeGreaterThanOrEqual(4)
    expect(railTop - time.bottom, `价位尺压到时间刻度（刻度底 ${time.bottom}、价位尺顶 ${railTop}）`).toBeGreaterThanOrEqual(16)

    // 四段首尾不交叠（顺序也锁死：图 → 图名 → 刻度 → 尺）。
    expect(plotBottom).toBeLessThan(title.top)
    expect(title.bottom).toBeLessThan(time.top)
    expect(time.bottom).toBeLessThan(railTop)
    expect(railTop).toBeLessThan(railBottom)
    // 画出来的底边必须就是那一份几何常量：常量改了不画、或画了不用常量，都在这里红。
    expect(plotBottom).toBe(COCKPIT_CHART_LAYOUT.plot.bottom)
  })

  /** 用户 2026-12-09：图太高，绘制区压小约 25–30%（定稿图区 122…290，高 168）。 */
  it('绘制区高度比定稿压掉 25–30%', () => {
    const frozenHeight = 290 - 122
    const height = COCKPIT_CHART_LAYOUT.plot.bottom - COCKPIT_CHART_LAYOUT.plot.top
    expect(height).toBeLessThanOrEqual(frozenHeight * 0.75)
    expect(height).toBeGreaterThanOrEqual(frozenHeight * 0.70)
  })

  /**
   * 卡头是 DOM（用户 2026-12-09）：徽记 22 + 卡名 13/1.4/650 + 右角动作 `margin-left:auto`；
   * 美术层里那三样藏掉；旧整块按钮的样式一条不许留。
   */
  it('卡头契约：DOM 卡头、卡名 13/650、右角动作推右、美术层三处隐藏', () => {
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    const name = css.slice(css.indexOf('.mi-cockpit-card__name {'), css.indexOf('}', css.indexOf('.mi-cockpit-card__name {')))
    expect(name).toContain('font-size: var(--font-card-title);')
    expect(name).toContain('font-weight: 650;')
    expect(name).toContain('line-height: var(--line-card-title);')
    // 右槽（药丸 + ↗）整组推到卡右缘。
    const right = css.slice(css.indexOf('.mi-cockpit-card__right {'), css.indexOf('}', css.indexOf('.mi-cockpit-card__right {')))
    expect(right, '右槽没有推到右缘').toContain('margin-left: auto;')
    // 美术层里那三样必须被藏（只藏这三处）。
    expect(css).toContain(".mi-cockpit-card__artwork [id='lblTitle']")
    expect(css).toContain(".mi-cockpit-card__artwork [id='obsLine']")
    expect(css).toContain(".mi-cockpit-card__artwork circle[cx='30'][cy='28']")
    // 旧整块按钮的样式与 content 一条不留。
    expect(css).not.toContain('.mi-cockpit-card__entry')
    expect(css).not.toContain("content: '›'")
  })
})

/**
 * 卡面「只剩上半截、字全是定稿样例」这类事故的结构守卫（用户 2026-12-12）。
 *
 * 三个可核的点，缺一个就会重演「看起来有数、其实是美术层里的样例值」：
 * 1. 写值真的跑过（`data-cockpit-applied=1`）且没有坏步骤（`data-cockpit-apply-failed`）；
 * 2. 持仓走势图与价位尺**都画出来了**（`#lsChart` 有曲线、`#bandB` 有孩子）；
 * 3. 有实时数据时，读数必须已经不是美术层里那组样例值（+0.45% / $5.28B）。
 */
describe('卡面完整渲染：写值跑过、图与尺都在、读数不是样例值', () => {
  it('有宿主数据时：applied=1、无 failed、曲线与价位尺都在、读数不是定稿样例', async () => {
    const host = await mount({ positioning, funding, liquidation, quote: { price: 45_900 } })
    const card = host.querySelector('.mi-cockpit-card')!
    expect(card.getAttribute('data-cockpit-applied'), '写值没跑').toBe('1')
    expect(card.getAttribute('data-cockpit-apply-failed'), '有步骤坏了').toBeNull()
    const art = host.querySelector('.mi-cockpit-card__artwork')!
    expect(art.querySelector('[data-cockpit-oi-curve]'), '持仓走势图没画').not.toBeNull()
    expect(art.querySelector('[data-cockpit-oi-time]'), '走势图时间刻度没画').not.toBeNull()
    expect(art.querySelector('[data-cockpit-oi-title]'), '走势图图名没画').not.toBeNull()
    expect((art.querySelector('#bandB')?.children.length ?? 0) > 0, '价位尺没画').toBe(true)
    // 定稿样例值是 +0.45% / $5.28B：写值真跑过就不可能还留着它们。
    expect(shown(host, 'lv1')).not.toBe('+0.45%')
    expect(shown(host, 'rv1')).not.toBe('$5.28B')
  })

  it('没有一点数据时（定稿兜底）：同一套图都要画，并且显式标出「样例值」', async () => {
    const host = await mount({})
    const card = host.querySelector('.mi-cockpit-card')!
    expect(card.getAttribute('data-cockpit-applied')).toBe('1')
    expect(card.getAttribute('data-cockpit-fallback'), '兜底没标出来').toBe('1')
    /**
     * 兜底要标得出来、也读得出来：卡名右侧一颗 ⓘ 带着「样例值」（说明句不进正文，用户 2026-11-10 定），
     * 点开就是那句——读者不会把样例当成真数。
     */
    const sampleHelp = card.querySelector<HTMLButtonElement>('[data-cockpit-sample] button[aria-label="查看说明"]')
    expect(sampleHelp, '兜底没有 ⓘ').not.toBeNull()
    expect(card.textContent).not.toContain(CARD.sampleValuesNote)
    await act(async () => sampleHelp!.click())
    expect(document.body.textContent).toContain(CARD.sampleValuesNote)
    const art = host.querySelector('.mi-cockpit-card__artwork')!
    expect(art.querySelector('[data-cockpit-oi-curve]'), '兜底态没有曲线').not.toBeNull()
    expect(art.querySelector('[data-cockpit-oi-title]'), '兜底态没有图名').not.toBeNull()
    expect(art.querySelectorAll('[data-cockpit-oi-time]'), '兜底态没有时间刻度').toHaveLength(2)
    expect((art.querySelector('#bandB')?.children.length ?? 0) > 0, '兜底态没有价位尺').toBe(true)
  })

  it('有宿主数据时不带兜底标记（不许把实时态画成样例态）', async () => {
    const host = await mount({ positioning })
    const card = host.querySelector('.mi-cockpit-card')!
    expect(card.getAttribute('data-cockpit-fallback')).toBeNull()
    expect(card.querySelector('[data-cockpit-sample]')).toBeNull()
  })
})
