// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { RoosterPriceLine, RoosterSparkline } from './RoosterChartParts'

let container: HTMLDivElement | undefined
let root: Root | undefined

afterEach(() => {
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
})

function mount(node: ReturnType<typeof createElement>): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(node) })
  return container
}

const points = [
  { at: '2026-12-25T00:00:00.000Z', value: 1 },
  { at: '2026-12-26T00:00:00.000Z', value: 2 }
]

describe('酉鸡图表部件', () => {
  it('价格图有 role=img 与可访问名，且不再 aria-hidden', () => {
    const dom = mount(createElement(RoosterPriceLine, { points, upper: 3, lower: 0, instrument: 'btc', ariaLabel: 'BTC 24 小时 价格与关键位' }))
    const svg = dom.querySelector('svg.chart')
    expect(svg?.getAttribute('role')).toBe('img')
    expect(svg?.getAttribute('aria-label')).toBe('BTC 24 小时 价格与关键位')
    expect(svg?.getAttribute('data-instrument')).toBe('btc')
    expect(svg?.hasAttribute('aria-hidden')).toBe(false)
    expect(svg?.querySelector('path.price')).not.toBeNull()
    expect(svg?.querySelector('line.lv-upper')).not.toBeNull()
    expect(svg?.querySelector('line.lv-lower')).not.toBeNull()
  })

  it('序列色读图表色板 token，不借 --pnl-* 或 --accent', () => {
    const dom = mount(createElement(RoosterSparkline, { points, tone: 'up' }))
    const line = dom.querySelector('polyline')
    expect(line?.getAttribute('stroke')).toBe('var(--mi-dashboard-chart-bull)')
    expect(dom.querySelector('svg.rooster-spark')).not.toBeNull()
    expect(dom.querySelector('.mi-crypto-dashboard')).toBeNull()
  })

  it('价位签贴虚线端部：相近时下签避让到左端，HTML 签不被 SVG 拉伸', () => {
    const closePoints = [
      { at: '2026-12-25T00:00:00.000Z', value: 1 },
      { at: '2026-12-26T00:00:00.000Z', value: 1.5 }
    ]
    const dom = mount(createElement(RoosterPriceLine, {
      points: closePoints, upper: 1.4, lower: 1.3, instrument: 'btc', ariaLabel: 'BTC',
      upperLabel: '1.40', lowerLabel: '1.30'
    }))
    const upper = dom.querySelector('.chart-tag--upper')
    const lower = dom.querySelector('.chart-tag--lower')
    expect(dom.querySelector('.chart-plot svg.chart')).not.toBeNull()
    expect(upper?.textContent).toBe('1.40')
    expect(lower?.textContent).toBe('1.30')
    expect(lower?.classList.contains('chart-tag--left')).toBe(true)
    expect(upper?.classList.contains('chart-tag--left')).toBe(false)
    expect((upper as HTMLElement | null)?.style.top).toMatch(/^\d+(\.\d+)?%$/u)
  })
})
