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
    expect(line?.getAttribute('stroke')).toBe('var(--mi-dashboard-chart-qqq)')
    expect(dom.querySelector('.mi-crypto-dashboard.rooster-chart-tokens')).not.toBeNull()
  })
})
