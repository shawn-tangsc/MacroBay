// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../../contracts/intelligencePublicQueryMethods'
import { productText } from '../../../shared/i18n/productText'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import { clearFuturesCrowdingReadGate } from '@capabilities/derivatives/ui'
import { PositioningPanel } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from '../cockpit/cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'

/**
 * 清算参考层（2026-12-07，用户真机问「清算层怎么没有」）。
 *
 * 四条是一次读出顺序：**默认关**（一颗请求都不发）→ 打开才发、图上出现带且标签带「估算」→
 * 打开后价格轴撑到能容下带（足迹柱被压扁是这件事的代价）→ 读不到时给具名缺口、不画空层。
 * 哪一条坏了，读者要么白花一次请求，要么看见一层没有出处的“清算”。
 */
const hour = 3_600_000
const asOfOf = (payload: unknown): string => (payload as { asOf: string }).asOf

const day = new Date(Date.UTC(2026, 11, 7, 10, 0, 0)).toISOString()
const at = (hoursAgo: number): string => new Date(Date.parse(day) - hoursAgo * hour).toISOString()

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

/** 真数据形状：70 档、最密 44,400–44,700。这里只留几档，判定与几何同源。 */
const footprintBands = [
  { lowPrice: 43_800, highPrice: 44_100, buyVolume: 100, sellVolume: 80 },
  { lowPrice: 44_100, highPrice: 44_400, buyVolume: 2_000, sellVolume: 1_100 },
  { lowPrice: 44_400, highPrice: 44_700, buyVolume: 66_000, sellVolume: 66_361 },
  { lowPrice: 44_700, highPrice: 45_000, buyVolume: 900, sellVolume: 700 }
]

/** 契约要求档位**升序且不重复**：乱序的档位在渲染层读口就被退回「读不到」。 */
const liquidationLevels = [
  { price: 41_300, notionalUsd: 5.0e8 },
  { price: 43_000, notionalUsd: 1.0e8 },
  { price: 48_500, notionalUsd: 4.0e8 }
]

type Mode = 'ok' | 'liquidation-unavailable'

const calls: string[] = []

function stubInvoke(mode: Mode): void {
  const invoke = async (_product: string, method: string, payload: unknown): Promise<unknown> => {
    calls.push(method)
    const asOf = asOfOf(payload)
    const asset = (payload as { asset: 'btc' | 'eth' }).asset
    if (method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity) {
      return {
        state: 'available', asOf, windowMs: 7 * 24 * hour, barMs: hour, bars: 168,
        bands: { [asset]: footprintBands, [asset === 'btc' ? 'eth' : 'btc']: footprintBands }
      }
    }
    if (method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLiquidationMapReference) {
      if (mode === 'liquidation-unavailable') {
        return { state: 'unavailable', failureCode: 'liquidation-map-reference-query-unavailable' }
      }
      return {
        state: 'available', asOf, asset, lastPrice: 44_500, rangeLow: 40_975, rangeHigh: 53_933,
        notionalUnit: 'usd', estimated: true, levels: liquidationLevels
      }
    }
    return { state: 'unavailable', failureCode: 'unexpected-method' }
  }
  ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = { products: { invoke } }
}

/** happy-dom 没有排版：替浏览器回答足迹图画布量到的那个尺寸。 */
function measured(width: number, height: number): void {
  const isPlot = (node: Element): boolean => node.classList.contains('mi-positioning-footprint__plot')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? width : 0 }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? height : 0 }
  })
}

/** 读是 promise 链：flush 到宏任务，别拿两次 microtask 猜。 */
async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
  }
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  // 合并器是模块级缓存：用例之间不清，下一条用例会拿到上一条的读数（那正是它的用途）。
  clearFuturesCrowdingReadGate()
  calls.length = 0
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

async function render(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        funding, positioning, window: '24h', onWindowChange: () => undefined, text, footprintEnabled: true
      })
    }))
  })
  // 两次读都是 promise：让它们落地。
  await settle()
  return container
}

describe('足迹图上的清算参考层', () => {
  it('默认关：整行照画，但清算层一次请求都不发，也不画带', async () => {
    stubInvoke('ok')
    measured(800, 220)
    const container = await render()
    expect(calls).toEqual([INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity])
    expect(container.querySelectorAll('[data-liquidation-band]')).toHaveLength(0)
    expect(container.querySelector('.mi-positioning-footprint__plot svg')).not.toBeNull()
  })

  it('打开才发请求：图上出现两条带，标签带「估算」，价格轴撑到能容下带', async () => {
    stubInvoke('ok')
    measured(800, 220)
    const container = await render()
    // 数值先取下来：React 复用同一个 <rect> 节点，切完再读会读到新值。
    const barBefore = container.querySelector('[data-band="44700-45000"] rect')!
    const yBefore = Number(barBefore.getAttribute('y'))
    const heightBefore = Number(barBefore.getAttribute('height'))

    const toggle = container.querySelector('.mi-positioning-panel__footprint-row [role="switch"]') as HTMLElement
    await act(async () => { toggle.click() })
    await settle()

    expect(calls).toContain(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLiquidationMapReference)
    const bands = container.querySelectorAll('[data-liquidation-band]')
    // 三个估算价位里最密的两条：41,300 与 48,500（43,000 那条被舍掉）。
    expect([...bands].map((band) => band.getAttribute('data-liquidation-band')))
      .toEqual(['41150-41450', '48350-48650'])
    const labels = [...container.querySelectorAll('.mi-positioning-footprint__liquidation-label')]
      .map((node) => node.textContent ?? '')
    expect(labels.every((label) => label.includes(text.liquidationEstimated))).toBe(true)
    expect(labels.join(' ')).toContain('41,150–41,450')

    // 价格轴从足迹自己的范围撑到带的位置：同一根柱被压到更靠下、更矮。
    const barAfter = container.querySelector('[data-band="44700-45000"] rect')!
    expect(Number(barAfter.getAttribute('y'))).toBeGreaterThan(yBefore)
    expect(Number(barAfter.getAttribute('height'))).toBeLessThan(heightBefore)
  })

  it('清算层读不到：给具名缺口，不画空层', async () => {
    stubInvoke('liquidation-unavailable')
    measured(800, 220)
    const container = await render()
    const toggle = container.querySelector('.mi-positioning-panel__footprint-row [role="switch"]') as HTMLElement
    await act(async () => { toggle.click() })
    await settle()

    expect(container.querySelectorAll('[data-liquidation-band]')).toHaveLength(0)
    const gap = container.querySelector('[data-liquidation-gap="unavailable"]')
    expect(gap?.textContent).toBe(text.liquidationUnavailable)
  })

  it('资产切换真的切：点 ETH 就用 eth 重新读，图跟着换', async () => {
    stubInvoke('ok')
    measured(800, 220)
    const container = await render()
    const assets = [...container.querySelectorAll('.mi-positioning-footprint__head button')]
    const eth = assets.find((button) => button.textContent === text.assets.eth) as HTMLElement | undefined
    expect(eth, '行头要有 BTC/ETH 小切换').toBeDefined()
    await act(async () => { eth!.click() })
    await settle()

    const footprintCalls = calls.filter((method) => method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity)
    expect(footprintCalls).toHaveLength(2)
    expect(container.querySelector('.mi-positioning-footprint')?.getAttribute('data-footprint-asset')).toBe('eth')
  })

  it('重试冷却：点一次重试后按钮禁用，冷却结束自动恢复（同一行各自计时）', async () => {
    vi.useFakeTimers()
    try {
      stubInvoke('liquidation-unavailable')
      measured(800, 220)
      const container = document.createElement('div')
      document.body.append(container)
      const root = createRoot(container)
      roots.push(root)
      // 足迹图读不到：给重试按钮。
      ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = {
        products: {
          invoke: async (_product: string, method: string, payload: unknown) => {
            calls.push(method)
            void payload
            return method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity
              ? { state: 'unavailable', failureCode: 'footprint-density-query-unavailable' }
              : { state: 'unavailable', failureCode: 'x' }
          }
        }
      }
      await act(async () => {
        root.render(createElement(ShellTimeZoneProvider, {
          timeZone: 'UTC',
          children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
            funding, positioning, window: '24h', onWindowChange: () => undefined, text, footprintEnabled: true
          })
        }))
      })
      const settleTimers = async (): Promise<void> => {
        for (let index = 0; index < 6; index += 1) await act(async () => { vi.advanceTimersByTime(0); await Promise.resolve() })
      }
      await settleTimers()

      const retry = container.querySelector('.mi-positioning-panel__footprint-row .mi-positioning-panel__ratio-retry') as HTMLButtonElement | null
      expect(retry, '读不到时要有重试').not.toBeNull()
      expect(retry!.disabled).toBe(false)
      await act(async () => { retry!.click() })
      // 点过之后立刻进入冷却：按钮禁用、文案换成冷却句。
      const after = container.querySelector('.mi-positioning-panel__footprint-row .mi-positioning-panel__ratio-retry') as HTMLButtonElement
      expect(after.disabled).toBe(true)
      expect(after.getAttribute('data-retry-cooling')).toBe('true')
      expect(after.textContent).toBe(text.retryCooling)

      // 冷却 60 秒后自动恢复。
      await act(async () => { vi.advanceTimersByTime(61_000); await Promise.resolve() })
      const later = container.querySelector('.mi-positioning-panel__footprint-row .mi-positioning-panel__ratio-retry') as HTMLButtonElement
      expect(later.disabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('429：文案是限流句而不是「没读到」，且冷却期内再挂载零请求', async () => {
    // 真机形状：HTTP 429 经 client 回成 futures-crowding-rate-limited。
    stubInvoke('ok')
    ;(globalThis as unknown as { window: { platform: unknown } }).window.platform = {
      products: {
        invoke: async (_product: string, method: string, payload: unknown) => {
          calls.push(method)
          void payload
          if (method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity) {
            return { state: 'unavailable', failureCode: 'futures-crowding-rate-limited' }
          }
          return { state: 'unavailable', failureCode: 'x' }
        }
      }
    }
    measured(800, 220)
    const first = document.createElement('div')
    document.body.append(first)
    const root = createRoot(first)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
          funding, positioning, window: '24h', onWindowChange: () => undefined, text, footprintEnabled: true
        })
      }))
    })
    await settle()
    const note = first.querySelector('.mi-positioning-panel__footprint-row .mi-positioning-panel__ratio-note')
    // 限流句子在前，后面跟着那枚已进冷却的重试按钮（按钮文案被换成冷却句）。
    expect(note?.textContent ?? '', '限流要有自己的句子').toContain(text.rateLimited)
    const requestsAfterFirstMount = calls.filter((method) => method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity).length
    expect(requestsAfterFirstMount).toBe(1)

    // 冷却期内再挂一次：零请求（退避，把额度让给采集）。
    const second = document.createElement('div')
    document.body.append(second)
    const secondRoot = createRoot(second)
    roots.push(secondRoot)
    await act(async () => {
      secondRoot.render(createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(PositioningPanel, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
          funding, positioning, window: '24h', onWindowChange: () => undefined, text, footprintEnabled: true
        })
      }))
    })
    await settle()
    const requestsAfterSecondMount = calls.filter((method) => method === INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity).length
    expect(requestsAfterSecondMount).toBe(requestsAfterFirstMount)
  })
})
