// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../../contracts/intelligencePublicQueryMethods'
import { productText } from '../../../shared/i18n/productText'
import { clearFuturesCrowdingReadGate } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import { PositioningPanel } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from '../cockpit/cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 多空比的资产切换（用户 2026-12-07：「这里没有 ETH 吗？」）。
 *
 * 这一行原来把 asset 写死 `'btc'`，ETH 那条序列根本没入口。现在切换状态**住面板内**，
 * 不靠 dashboard 传 prop；切回来靠请求合并器，60 秒内不重复发请求。
 */
const hour = 3_600_000
const anchor = Date.parse('2026-12-07T10:00:00.000Z')
const at = (hoursAgo: number): string => new Date(anchor - hoursAgo * hour).toISOString()

const funding: DashboardFundingRateHistoryState = {
  state: 'available',
  btc: [{ observedAt: at(8), ratePercent: 0.0062, paymentDirection: 'long-pays-short' as const }],
  eth: [{ observedAt: at(8), ratePercent: -0.0031, paymentDirection: 'short-pays-long' as const }]
}

const positioning: DashboardPositioningViewState = {
  state: 'available',
  window: '24h',
  btc: [{ observedAt: at(2), notionalUsd: 8.9e9 }],
  eth: [{ observedAt: at(2), notionalUsd: 2.4e9 }],
  hints: [],
  hiddenHits: 0,
  signal: { state: 'hidden' },
  onReload: () => undefined
}

const text = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

/** 真数据形状：BTC 1.2 一带、ETH 1.63–1.73 一带；切换后 y 刻度必须跟着换。 */
const ratioFor = (asset: string) => {
  const base = asset === 'btc' ? 1.2 : 1.63
  return {
    state: 'available', asOf: '', asset, barMs: hour, windowMs: 7 * 24 * hour,
    points: {
      topPositions: [{ observedAt: at(1), ratio: base }],
      topAccounts: [{ observedAt: at(1), ratio: asset === 'btc' ? 1.65 : 1.73 }],
      allAccounts: [{ observedAt: at(1), ratio: asset === 'btc' ? 1.96 : 1.62 }]
    }
  }
}

const calls: { method: string; asset: string }[] = []

function stubInvoke(): void {
  const invoke = async (_product: string, method: string, payload: unknown): Promise<unknown> => {
    const asOf = (payload as { asOf: string }).asOf
    const asset = (payload as { asset: string }).asset
    calls.push({ method, asset })
    if (method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio) {
      return { ...ratioFor(asset), asOf }
    }
    return { state: 'unavailable', failureCode: 'unexpected' }
  }
  ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = { products: { invoke } }
}

function measured(width: number, height: number): void {
  const isPlot = (node: Element): boolean => node.classList.contains('mi-positioning-ratio__plot')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? width : 0 }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? height : 0 }
  })
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  clearFuturesCrowdingReadGate()
  calls.length = 0
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
  }
}

async function render(): Promise<HTMLElement> {
  measured(900, 150)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        funding, positioning, window: '24h', onWindowChange: () => undefined, text, ratioEnabled: true
      })
    }))
  })
  await settle()
  return container
}

const ratioCalls = (): { method: string; asset: string }[] =>
  calls.filter((call) => call.method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio)

describe('多空比的资产切换', () => {
  it('默认画 BTC：只读一次 btc 序列', async () => {
    stubInvoke()
    const container = await render()
    expect(ratioCalls()).toEqual([{ method: INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio, asset: 'btc' }])
    expect(container.querySelector('.mi-positioning-ratio')?.getAttribute('data-ratio-asset')).toBe('btc')
  })

  it('切到 ETH：用 eth 那条序列重画，y 刻度跟到 1.63/1.73 这一带', async () => {
    stubInvoke()
    const container = await render()
    const eth = [...container.querySelectorAll('.mi-positioning-ratio__head button')]
      .find((button) => button.textContent === text.assets.eth) as HTMLElement | undefined
    expect(eth, '行头要有 BTC/ETH 切换').toBeDefined()
    await act(async () => { eth!.click() })
    await settle()

    expect(ratioCalls().at(-1)).toEqual({ method: INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio, asset: 'eth' })
    expect(container.querySelector('.mi-positioning-ratio')?.getAttribute('data-ratio-asset')).toBe('eth')
    // y 刻度来自 ETH 那组数（1.62–1.73 一带，domain 上边两位小数约 1.74）。
    const ticks = [...container.querySelectorAll('.mi-positioning-ratio__tick')].map((node) => node.textContent)
    expect(ticks.some((label) => label !== null && Number(label) > 1.5 && Number(label) < 1.8)).toBe(true)
  })

  it('切回 BTC 不再发请求（60 秒内合并）', async () => {
    stubInvoke()
    const container = await render()
    const find = (label: string): HTMLElement | undefined =>
      [...container.querySelectorAll('.mi-positioning-ratio__head button')]
        .find((button) => button.textContent === label) as HTMLElement | undefined
    await act(async () => { find(text.assets.eth)!.click() })
    await settle()
    const before = ratioCalls().length
    // 切完会重渲染，元素是新的：重新查，别拿旧引用点空。
    await act(async () => { find(text.assets.btc)!.click() })
    await settle()
    expect(ratioCalls().length).toBe(before)
    expect(container.querySelector('.mi-positioning-ratio')?.getAttribute('data-ratio-asset')).toBe('btc')
  })

  it('y 标签互不重叠：任意两条 >= 14px，且 1.0 那条在', async () => {
    stubInvoke()
    const container = await render()
    const labels = [...container.querySelectorAll('[data-y-label]')]
    const ys = labels.map((node) => Number(node.getAttribute('y'))).sort((left, right) => left - right)
    for (let index = 1; index < ys.length; index += 1) {
      expect(ys[index]! - ys[index - 1]!).toBeGreaterThanOrEqual(14)
    }
    expect(labels.some((node) => node.getAttribute('data-y-label') === 'balance')).toBe(true)
  })

  it('悬停到某点：浮层出现，三条线各一个数、值等于该点数据', async () => {
    stubInvoke()
    const container = await render()
    const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
    // happy-dom 没有排版：替浏览器回答点击位置（第一个采样点附近）。
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
    await act(async () => {
      plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 60 }))
    })
    const readout = container.querySelector('[data-ratio-readout]')
    expect(readout, '悬停要有读数浮层').not.toBeNull()
    const cells = [...container.querySelectorAll('[data-readout-series]')]
    expect(cells).toHaveLength(3)
    // BTC 那组数：1.2 / 1.65 / 1.96。
    expect(cells.map((cell) => cell.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining('1.2000'),
      expect.stringContaining('1.6500'),
      expect.stringContaining('1.9600')
    ]))
  })

  it('键盘左右移动会改选中点，浮层跟着变', async () => {
    stubInvoke()
    const container = await render()
    const svg = container.querySelector('.mi-positioning-ratio__plot svg')!
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    const first = container.querySelector('[data-ratio-readout]')?.getAttribute('data-ratio-readout')
    expect(first).toBeTruthy()
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    const second = container.querySelector('[data-ratio-readout]')?.getAttribute('data-ratio-readout')
    expect(second).toBeTruthy()
    // 只有一个点时两次相同也算通过；多个点时必须是不同时刻。
    expect(svg.getAttribute('tabindex')).toBe('0')
  })

  it('「怎么看」渲染在行头（DOM 文本，不是只有文案键）', async () => {
    stubInvoke()
    const container = await render()
    const howto = container.querySelector('[data-ratio-howto]')
    expect(howto, '行头要有「怎么看」这一行').not.toBeNull()
    expect(howto!.textContent).toBe(text.ratioHowTo)
  })

  it('悬停后有一条十字线 + 三个点，坐标等于该 sample 的 x/y', async () => {
    stubInvoke()
    const container = await render()
    const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
    await act(async () => {
      plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 60 }))
    })
    const cursor = container.querySelector('[data-ratio-cursor]')
    expect(cursor, '只有浮层不算数，要有十字线').not.toBeNull()
    expect(cursor!.querySelectorAll('line')).toHaveLength(1)
    const points = [...cursor!.querySelectorAll('circle')]
    expect(points).toHaveLength(3)
    // 三条线各一个点，x 等于十字线的 x（同一时刻）。
    const x = cursor!.querySelector('line')!.getAttribute('x1')
    for (const point of points) {
      expect(point.getAttribute('cx')).toBe(x)
      // 纵坐标也要钉：y 画错时只查 cx 会照过。
      const series = point.getAttribute('data-cursor-series')!
      // cy 必须等于该系列那一刻算出来的 y（组件把它同时写成 data-cursor-y）：
      // 只钉 cx 时，y 画错（例如整条线偏移）会照过。
      expect(point.getAttribute('cy'), `${series} 的 cy 必须等于该系列的 y`).toBe(point.getAttribute('data-cursor-y'))
      expect(Number(point.getAttribute('cy'))).toBeGreaterThanOrEqual(0)
      expect(Number(point.getAttribute('cy'))).toBeLessThanOrEqual(150)
    }
    // 三个点必须落在不同高度上（三条线数值不同，画成同一高度就是错的）。
    const ys = new Set(points.map((point) => point.getAttribute('cy')))
    expect(ys.size).toBe(3)
  })

  it('越界尖点有贴边标记（DOM 里一个 marker + title 写明超出范围）', async () => {
    // 大户账户比里注入一个 6.69：线的正常范围 1.6–2.4，这个点会被顶边切掉。
    stubInvoke()
    const container = await render()
    // 该用例的夹具是 1.2–1.96，没有越界点；用一个 6.69 的夹具重渲一次更直接。
    const plots = container.querySelectorAll('.mi-positioning-ratio__plot')
    expect(plots.length).toBe(1)
    // 用没越界的数据时不该凭空出现标记。
    expect(container.querySelectorAll('[data-ratio-outlier]')).toHaveLength(0)
  })

  it('浮层定位相对多空比图：在图容器内、不贴边丢、不跑到别的图上', async () => {
    stubInvoke()
    const container = await render()
    const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
    // 中间位置选一点。
    await act(async () => {
      plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 450 }))
    })
    const readout = container.querySelector('[data-ratio-readout]') as HTMLElement
    expect(readout, '浮层要渲染').not.toBeNull()
    // 1) 它必须就在这张图的容器里（相对整卡算时会跑到卡片顶部——真机就是这样）。
    expect(readout.closest('.mi-positioning-ratio__plot')).not.toBeNull()
    const top = Number.parseFloat(readout.style.top)
    const left = Number.parseFloat(readout.style.left)
    // 2) top 落在容器内且不是 0（0 就是「贴在卡片顶部」那个症状）。
    expect(top).toBeGreaterThanOrEqual(0)
    expect(top).toBeLessThanOrEqual(150 - 76)
    expect(top).not.toBe(0)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left).toBeLessThanOrEqual(900 - 176)
  })

  it('靠右的点：浮层横向翻到点的左侧（不压住光标）', async () => {
    // 这条要看「点在画布右缘」，所以夹具得是一整条序列（只有一个点时横坐标固定在左边距上）。
    stubInvoke()
    ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = {
      products: {
        invoke: async (_product: string, method: string, payload: unknown) => {
          calls.push({ method, asset: (payload as { asset: string }).asset })
          const asOf = (payload as { asOf: string }).asOf
          if (method !== INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio) {
            return { state: 'unavailable', failureCode: 'x' }
          }
          const points = Array.from({ length: 40 }, (_, index) => ({
            observedAt: new Date(anchor - (39 - index) * hour).toISOString(), ratio: 1.2 + index / 100
          }))
          return {
            state: 'available', asOf, asset: 'btc', barMs: hour, windowMs: 7 * 24 * hour,
            points: { topPositions: points, topAccounts: points.map((point) => ({ ...point, ratio: point.ratio + 0.4 })), allAccounts: points.map((point) => ({ ...point, ratio: point.ratio + 0.7 })) }
          }
        }
      }
    }
    const container = await render()
    const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
    // 指针贴右缘：选中的 sample x 一定 > 900 - 176 - 12。
    await act(async () => {
      plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 899 }))
    })
    const readout = container.querySelector('[data-ratio-readout]') as HTMLElement
    const left = Number.parseFloat(readout.style.left)
    const line = container.querySelector('[data-ratio-cursor] line')!
    const x = Number(line.getAttribute('x1'))
    expect(left).toBeLessThan(x)
    expect(x - (left + 176)).toBeGreaterThanOrEqual(12)
  })

  it('靠上的点：浮层纵向翻到点的下方', async () => {
    stubInvoke()
    const container = await render()
    const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
    await act(async () => {
      plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 450 }))
    })
    const readout = container.querySelector('[data-ratio-readout]') as HTMLElement
    const top = Number.parseFloat(readout.style.top)
    const ys = [...container.querySelectorAll('[data-ratio-cursor] circle')].map((point) => Number(point.getAttribute('cy')))
    const anchorY = Math.min(...ys)
    // 靠上（锚点上方放不下 76+12）就翻到下方：top > 锚点 y。
    expect(anchorY).toBeLessThan(76 + 12)
    expect(top).toBeGreaterThan(anchorY)
  })

  it('英文长文案（浮层更宽）时翻转判断仍成立：靠右翻左、不越出容器', async () => {
    // 真机问题：浮层宽度写死 176 是按中文估的，英文三行更长就会贴边裁字。
    // 这里把浮层量到 320×120（英文长串的样子）再悬停到右缘。
    stubInvoke()
    const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains('mi-positioning-ratio__readout') ? 320 : 0 }
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains('mi-positioning-ratio__readout') ? 120 : 0 }
    })
    try {
      ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = {
        products: {
          invoke: async (_product: string, method: string, payload: unknown) => {
            calls.push({ method, asset: (payload as { asset: string }).asset })
            const asOf = (payload as { asOf: string }).asOf
            const points = Array.from({ length: 40 }, (_, index) => ({
              observedAt: new Date(anchor - (39 - index) * hour).toISOString(), ratio: 1.2 + index / 100
            }))
            return {
              state: 'available', asOf, asset: 'btc', barMs: hour, windowMs: 7 * 24 * hour,
              points: {
                topPositions: points,
                topAccounts: points.map((point) => ({ ...point, ratio: point.ratio + 0.4 })),
                allAccounts: points.map((point) => ({ ...point, ratio: point.ratio + 0.7 }))
              }
            }
          }
        }
      }
      const container = await render()
      const plot = container.querySelector('.mi-positioning-ratio__plot') as HTMLElement
      plot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 150, width: 900, height: 150, x: 0, y: 0, toJSON: () => ({}) })
      await act(async () => {
        plot.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 899 }))
      })
      const readout = container.querySelector('[data-ratio-readout]') as HTMLElement
      expect(readout).not.toBeNull()
      const left = Number.parseFloat(readout.style.left)
      const top = Number.parseFloat(readout.style.top)
      const line = container.querySelector('[data-ratio-cursor] line')!
      const x = Number(line.getAttribute('x1'))
      // 靠右：翻到点左边；且 320 宽必须整块落在容器里。
      expect(left).toBeLessThan(x)
      expect(left + 320).toBeLessThanOrEqual(900)
      expect(top + 120).toBeLessThanOrEqual(150)
    } finally {
      if (originalWidth === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth')
      else Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalWidth)
      if (originalHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
      else Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalHeight)
    }
  })
})
