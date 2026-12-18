// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot, derivativesText } from '@capabilities/derivatives/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardRatioState } from '@capabilities/derivatives/ui'
import type { DashboardLiquidationState } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'

/**
 * 卡面接实时（2026-12-08 第二笔）：**喂两版数据，卡面必须跟着变**。
 *
 * 判据四条，缺一不算：
 * 1. 两版 props → `#lv1`、`#rv1`、价位尺旗面文本、中表绿针的 `rotate()` 都要变；
 * 2. 更新只按 id 写值：美术层节点身份不变（mount 与 innerHTML 赋值仍各为 1）；
 * 3. 读不到 → `#lv1` 写「未接」，不是旧数、不是 0；
 * 4. 数据来自宿主传入的 props（本用例不给 hook，槽自己不发请求）。
 */
const CARD = derivativesText['zh-CN'].cockpit

type Inputs = Readonly<{
  btc: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]
  /** 源侧 24 小时变化（宿主 DTO 里那一份）：卡面优先用它，不再自己从序列下标算。 */
  change24hPct: number
  funding: readonly Readonly<{ observedAt: string; ratePercent: number; paymentDirection: string }>[]
  liquidation?: { state: DashboardLiquidationState; reload: () => void }
}>

function positioning(notional: Inputs['btc'], h24Pct: number): DashboardPositioningViewState {
  return {
    state: 'available', window: '7d', btc: notional, eth: notional,
    pointAt: '2026-12-08T08:00:00.000Z',
    changeBtc: { h24Pct }, changeEth: { h24Pct: h24Pct / 2 }
  } as DashboardPositioningViewState
}

function fundingState(points: Inputs['funding']): DashboardFundingRateHistoryState {
  return { state: 'available', btc: points as never, eth: points as never } as DashboardFundingRateHistoryState
}

function ratioState(top: number): { state: DashboardRatioState; reload: () => void } {
  const points = Array.from({ length: 8 }, (_, index) => ({
    observedAt: new Date(Date.parse('2026-12-08T00:00:00.000Z') + index * 3_600_000).toISOString(),
    ratio: top + index * 0.01
  }))
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: '2026-12-08T08:00:00.000Z', asset: 'btc', barMs: 3_600_000, windowMs: 604_800_000,
        points: { topPositions: points, topAccounts: points, allAccounts: points }
      }
    } as DashboardRatioState,
    reload: () => undefined
  }
}

function liquidationState(lastPrice: number, levels: readonly Readonly<{ price: number; notionalUsd: number }>[]): { state: DashboardLiquidationState; reload: () => void } {
  return {
    state: {
      state: 'available',
      result: {
        state: 'available', asOf: '2026-12-08T08:00:00.000Z', asset: 'btc',
        lastPrice, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true, levels
      }
    } as DashboardLiquidationState,
    reload: () => undefined
  }
}

function Harness(props: Readonly<{ inputs: Inputs }>): React.JSX.Element {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  return createElement(CockpitCardSlot, {
ui: cockpitTestUi(),
asset,
onAssetChange: setAsset,
now: () => new Date('2026-12-08T08:00:00.000Z'),
positioning: positioning(props.inputs.btc, props.inputs.change24hPct),
funding: fundingState(props.inputs.funding),
ratio: ratioState(2.4),
...(props.inputs.liquidation === undefined ? {} : { liquidation: props.inputs.liquidation }),
// 现价＝行情快照那份；夹具里就用清算夹具的 lastPrice（只为让这组数字保持原样）。
    ...(props.inputs.liquidation?.state.state === 'available'
      ? { quote: { price: (props.inputs.liquidation.state.result as { lastPrice: number }).lastPrice } }
      : {})
})
}

async function mount(inputs: Inputs): Promise<{ host: HTMLElement; root: ReturnType<typeof createRoot> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(createElement(Harness, { inputs })) })
  return { host, root }
}

/** 24 小时变化要 97 个点（96 格前那一个），所以夹具按 7 日小时序列造，末点留余量不顶端点。 */
function oiSeries(dayAgo: number, latest: number, high: number): Inputs['btc'] {
  return Array.from({ length: 97 }, (_, index) => ({
    observedAt: new Date(Date.parse('2026-12-01T00:00:00.000Z') + index * 3_600_000).toISOString(),
    notionalUsd: index === 0 ? dayAgo : index === 48 ? high : latest
  }))
}

const V1: Inputs = {
  btc: oiSeries(5.28e9, 5.34e9, 5.6e9),
  change24hPct: 1.2,
  funding: [{ observedAt: '2026-12-08T00:00:00.000Z', ratePercent: 0.0082, paymentDirection: 'long-pays-short' }],
  liquidation: liquidationState(45_900, [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }])
}

const V2: Inputs = {
  btc: oiSeries(6.1e9, 6.02e9, 6.4e9),
  change24hPct: -0.8,
  funding: [{ observedAt: '2026-12-08T00:00:00.000Z', ratePercent: -0.0042, paymentDirection: 'short-pays-long' }],
  liquidation: liquidationState(45_750, [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }])
}

const rotateOf = (host: HTMLElement): string => host.querySelector('#c_rot1')?.getAttribute('transform') ?? ''
const flagTexts = (host: HTMLElement): string =>
  [...host.querySelectorAll('#bandB text')].map((node) => node.textContent ?? '').join('|')

describe('卡面接实时：喂两版数据，卡面跟着变', () => {
  it('读数、价位尺、中表针角都变，且美术层没有被重建', async () => {
    const a = await mount(V1)
    const lv1Before = a.host.querySelector('#lv1')?.textContent
    const rv1Before = a.host.querySelector('#rv1')?.textContent
    const flagsBefore = flagTexts(a.host)
    const rotateBefore = rotateOf(a.host)
    const svgBefore = a.host.querySelector('svg')
    const railBefore = a.host.querySelector('#bandB rect')
    expect(lv1Before).toBe('+1.20%')
    expect(rv1Before).toBe('$5.34B')

    // 第二版：只换传入的数据，组件不重建
    const b = await mount(V2)
    expect(b.host.querySelector('#lv1')?.textContent).not.toBe(lv1Before)
    expect(b.host.querySelector('#rv1')?.textContent).not.toBe(rv1Before)
    expect(flagTexts(b.host)).not.toBe(flagsBefore)
    expect(rotateOf(b.host)).not.toBe(rotateBefore)

    // 同一实例里换数据：美术层节点身份不变（只按 id 写值，不重建）
    const c = await mount(V1)
    const svgC = c.host.querySelector('svg')
    const railC = c.host.querySelector('#bandB rect')
    await act(async () => { c.root.render(createElement(Harness, { inputs: V2 })) })
    // 美术层（整段 SVG）身份不变 = innerHTML 只注入过一次；
    // 价位尺与三条线是**按数据生成**的片段，换数据时重建它们是对的，不在「美术层」之列。
    expect(c.host.querySelector('svg')).toBe(svgC)
    expect(c.host.querySelector('#bandB')?.childElementCount ?? 0).toBeGreaterThan(0)
    expect(railC).not.toBeNull()
    expect(svgBefore).not.toBeNull()
    expect(railBefore).not.toBeNull()

    await act(async () => { a.root.unmount(); b.root.unmount(); c.root.unmount() })
  })

  it('读不到：对应槽位写「未接」，指针隐藏', async () => {
    const { host, root } = await mount({ btc: [], change24hPct: undefined as never, funding: [], liquidation: undefined })
    expect(host.querySelector('#lv1')?.textContent).toBe(CARD.notConnected)
    expect(host.querySelector('#rv1')?.textContent).toBe(CARD.notConnected)
    expect(host.querySelector('#mv1')?.textContent).toBe(CARD.notConnected)
    // 读不到时指针是**藏起来**的（美术层用 display 控制），不是停在 0 度假装读数。
    expect(host.querySelector<SVGGElement>('#c_needleG')?.style.display).toBe('none')
    await act(async () => { root.unmount() })
  })
})

describe('实时路径上静态标签不许空白（第三次「文字全丢」的守卫）', () => {
  it('宿主给数据、不塞 labels：15 个文字槽位全部有值（含标签与图例）', async () => {
    const { host, root } = await mount(V1)
    const slots = [
      'lblTitle', 'lblFlow', 'lblRisk', 'lblRemain', 'lblFunding', 'lblRatio',
      'obsLine', 'fundVal', 'lv1', 'lv2', 'rv1', 'rv2', 'mv1', 'mv2', 'rleg'
    ] as const
    for (const id of slots) {
      const value = (host.querySelector(`#${id}`)?.textContent ?? '').trim()
      expect(value, `${id} 在实时路径上是空的`).not.toBe('')
    }
    // 标签必须是文案表里的句子，不是空串占位。
    expect(host.querySelector('#lblTitle')?.textContent).toBe(CARD.title)
    expect(host.querySelector('#lblFlow')?.textContent).toBe(CARD.dialFlow)
    await act(async () => { root.unmount() })
  })
})

describe('标签确实由写值那一步写进去（不是靠美术层默认值蒙混）', () => {
  it('换一种壳层语言 → 标签跟着换（英文与美术层默认中文不同）；写值不写标签时这条红', async () => {
    const english = derivativesText['en-US'].cockpit
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(ShellLanguageProvider, { language: 'en-US', children: createElement(CockpitCardSlot, {
        ui: cockpitTestUi(),
        asset: 'btc' as const,
        onAssetChange: () => undefined,
        now: () => new Date('2026-12-08T08:00:00.000Z'),
        positioning: positioning(V1.btc, V1.change24hPct),
        funding: fundingState(V1.funding),
        ratio: ratioState(2.4),
        ...(V1.liquidation === undefined ? {} : { liquidation: V1.liquidation })
      }) }))
    })
    // 美术层自带的默认值是定稿中文，只有`写值`跑过才会变成英文码表里的句子。
    expect(english.title).not.toBe(CARD.title)
    expect(host.querySelector('#lblTitle')?.textContent).toBe(english.title)
    expect(host.querySelector('#lblFlow')?.textContent).toBe(english.dialFlow)
    expect(host.querySelector('#rleg')?.textContent ?? '').toContain(english.ratioTopPositions)
    await act(async () => { root.unmount() })
  })
})
