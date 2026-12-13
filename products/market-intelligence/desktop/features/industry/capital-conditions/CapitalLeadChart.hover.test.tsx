// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { CapitalLeadChart } from './CapitalLeadChart'
import type { LeadChart } from './capitalLeadReadings'

/**
 * 小图的悬停交互（用户 2026-12-13：「鼠标移动上去，不能交互啊」）。
 *
 * 三条判据，删掉交互任何一条都会红：
 * 1. 移到某一天 → 浮层出现，写那天的日期与**两条线**的值；
 * 2. 移出 → 浮层消失，不残留；
 * 3. 不悬停时浮层根本不在 DOM 里（不是「透明的占位」）。
 *
 * 定位与外观复用资金流图那套（`placeFlowTooltip` + `__chart-tooltip` / `__chart-crosshair`），
 * 这里只测行为，不测像素。
 */
const chart: LeadChart = {
  kind: 'basis-point-diff',
  series: [
    { id: 'credit-spread-hy', points: [{ date: '2026-12-09', value: 0 }, { date: '2026-12-10', value: 11 }] },
    { id: 'credit-spread-ig', points: [{ date: '2026-12-09', value: 0 }, { date: '2026-12-10', value: 2 }] }
  ]
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = undefined
  host?.remove()
  host = undefined
})

function mount(): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(CapitalLeadChart, {
      chart,
      labelOf: (id: string) => (id === 'credit-spread-hy' ? '信用利差 HY' : '信用利差 IG'),
      formatTick: (value: number) => String(value),
      formatValue: (value: number) => `${value > 0 ? '+' : ''}${String(value)}bp`,
      summary: '外部资金条件走势：{from} 至 {to}；{series}。'
    }))
  })
  return host
}

describe('读屏名', () => {
  it('names the window and both ends of both lines, not just the line names', () => {
    // 反证（Chief 2026-12-13）：原先只有「信用利差 HY / 信用利差 IG」，窗口与首末值都没有；
    // 本卡其它图都带「从…到…、首值…末值」。把 aria-label 改回只拼线名，这条就红。
    const label = mount().querySelector('svg')?.getAttribute('aria-label') ?? ''
    expect(label).toContain('外部资金条件走势')
    expect(label).toContain('2026-12-09 至 2026-12-10')
    expect(label).toContain('信用利差 HY 0bp → +11bp')
    expect(label).toContain('信用利差 IG 0bp → +2bp')
  })
})

/** 给容器与 svg 定死盒子：happy-dom 不排版，量出来一律是 0。 */
function layout(host: HTMLDivElement): { box: HTMLElement; svg: SVGSVGElement } {
  const box = host.querySelector<HTMLElement>('.mi-capital-conditions__lead-chart')!
  const svg = host.querySelector<SVGSVGElement>('.mi-capital-conditions__lead-chart-svg')!
  Object.defineProperty(box, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 600, height: 108, right: 600, bottom: 108, x: 0, y: 0, toJSON: () => ({}) }) })
  Object.defineProperty(svg, 'getBoundingClientRect', { value: () => ({ left: 42, top: 8, width: 558, height: 76, right: 600, bottom: 84, x: 42, y: 8, toJSON: () => ({}) }) })
  return { box, svg }
}

describe('小图悬停：与资金流图同一套浮层', () => {
  it('不悬停时没有浮层；移到最右那天 → 浮层写日期与两条线的值', async () => {
    const host = mount()
    const { box } = layout(host)
    expect(host.querySelector('[data-flow-tooltip]')).toBeNull()

    await act(async () => {
      box.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 599, clientY: 40 }))
    })
    const tooltip = host.querySelector('.mi-capital-conditions__chart-tooltip')
    expect(tooltip).not.toBeNull()
    expect(tooltip!.textContent).toContain('2026-12-10')
    expect(tooltip!.textContent).toContain('信用利差 HY')
    expect(tooltip!.textContent).toContain('+11bp')
    expect(tooltip!.textContent).toContain('信用利差 IG')
    expect(tooltip!.textContent).toContain('+2bp')
    // 十字线与资金流图同一组类名（不是另造的一条线）。
    expect(host.querySelectorAll('[data-flow-crosshair]').length).toBe(2)
  })

  it('移出 → 浮层消失，不残留', async () => {
    const host = mount()
    const { box } = layout(host)
    await act(async () => {
      box.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 40 }))
    })
    expect(host.querySelector('[data-flow-tooltip]')).not.toBeNull()
    await act(async () => {
      // React 把 onMouseLeave 映射到 mouseout + relatedTarget 判断，直接派 mouseleave 不会触发。
      box.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    expect(host.querySelector('[data-flow-tooltip]')).toBeNull()
    expect(host.querySelector('[data-flow-crosshair]')).toBeNull()
  })
})
