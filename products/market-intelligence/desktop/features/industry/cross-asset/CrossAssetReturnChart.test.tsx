// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CrossAssetReturnChart } from './CrossAssetReturnChart'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

/** 展示时区由窗口级 provider 提供；测试固定 UTC，断言才与宿主时区无关。 */
const ScopedCrossAssetReturnChart = (props: Parameters<typeof CrossAssetReturnChart>[0]): React.ReactElement =>
  createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CrossAssetReturnChart, props) })

const points = [0, 1, 2].map(index => ({ at: `2026-09-14T12:${String(index * 5).padStart(2, '0')}:00.000Z`, returnPercent: index }))
const text = {
  chart: '收益率', assets: { index: '纳斯达克 100', btc: 'BTC', eth: 'ETH' },
  macroAssets: { dxy: '美元 DXY', gold: '黄金 XAU' }, noData: '无数据', forming: '实时未闭合', lineNoComparableData: '本段无数据',
  eventLine: '事件', eventsCollapsed: '已折叠 {count} 条',
  // 同一分钟里官方与 provider 都在、却没能确认是同一条时的说明（设计 145 §8 B）；原文见 productText。
  eventLineIdentityUnconfirmed: '同一分钟里官方日历也有一条发布，没能确认是同一条，两边的名字都保留'
} satisfies Parameters<typeof CrossAssetReturnChart>[0]['text']
describe('cross-asset return chart', () => {
  it('keeps solid lines and forming dots without persistent labels, and inspects the tail with the keyboard', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points }, forming: { index: { at: '2026-09-14T12:15:00.000Z', returnPercent: 1.5 }, btc: null, eth: null } })))
      expect([...host.querySelectorAll('[data-asset-line]')].every(path => !path.hasAttribute('stroke-dasharray'))).toBe(true)
      expect(host.querySelector('[data-forming-line] circle')).not.toBeNull()
      expect(host.querySelector('[data-forming-line] title')?.textContent).toBe(text.forming)
      expect(host.querySelector('[data-end-label]')).toBeNull()
      expect(host.querySelector('[data-cross-asset-plot] button')).toBeNull()
      const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 } as DOMRect)
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('2026-09-14 12:15:00 GMT')
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('+1.50%')
      expect(host.querySelector<HTMLElement>('[data-crosshair]')?.style.left).toBe('100%')
    } finally { await act(async () => root.unmount()); host.remove() }
  })
  it('draws the dollar and gold beside the crypto rows, and never hides the last line standing', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const macroCurves = { dxy: points.map((point, index) => ({ ...point, returnPercent: index - 1 })), gold: points }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points }, macroCurves })))

      // Five lines, the two macro references named exactly as the 市场状态 rows beside them are.
      const legend = [...host.querySelectorAll('[data-asset]')].map(button => button.textContent)
      expect(legend).toEqual(['纳斯达克 100', 'BTC', 'ETH', '美元 DXY', '黄金 XAU'])
      expect([...host.querySelectorAll('[data-asset-line]')].map(path => path.getAttribute('data-asset-line')))
        .toEqual(['index', 'btc', 'eth', 'dxy', 'gold'])
      // The macro legs publish closes, not streams: no live tail is drawn for them.
      expect(host.querySelector('[data-forming-line="dxy"]')).toBeNull()

      // Hiding one line leaves the others, and the last one standing cannot be hidden.
      await act(async () => host.querySelector<HTMLElement>('[data-asset="dxy"]')?.click())
      expect(host.querySelector('[data-asset-line="dxy"]')).toBeNull()
      expect(host.querySelector('[data-asset="dxy"]')?.getAttribute('aria-pressed')).toBe('false')
      expect(host.querySelector('[data-asset-line="gold"]')).not.toBeNull()
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('draws three lines when the wire carries no macro curves', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } })))
      expect([...host.querySelectorAll('[data-asset]')].map(button => button.textContent)).toEqual(['纳斯达克 100', 'BTC', 'ETH'])
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('inspects each genuine forming timestamp without filling other assets', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points }, forming: {
        index: { at: '2026-09-14T12:11:01.123Z', returnPercent: 2 },
        btc: { at: '2026-09-14T12:12:02.456Z', returnPercent: 2 },
        eth: { at: '2026-09-14T12:13:03.789Z', returnPercent: 2 }
      } })))
      const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 180 } as DOMRect)
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))
      let tooltip = host.querySelector<HTMLElement>('[role="tooltip"]')!
      expect(tooltip.textContent).toContain('12:13:03 GMT')
      expect(tooltip.textContent).toContain(text.forming)
      expect(tooltip.querySelector('[data-asset="eth"]')?.textContent).toContain('+2.00%')
      expect(tooltip.querySelector('[data-asset="btc"]')?.textContent).toContain(text.noData)
      expect(parseFloat(tooltip.style.left)).toBeLessThanOrEqual(182)
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
      tooltip = host.querySelector<HTMLElement>('[role="tooltip"]')!
      expect(tooltip.textContent).toContain('12:12:02 GMT')
      await act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX: 400, clientY: 0, bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:13:03 GMT')
    } finally { await act(async () => root.unmount()); host.remove() }
  })
  it('does not round a nonzero return to a false zero and uses themed controls', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const small = points.map(point => ({ ...point, returnPercent: .001 }))
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: small, btc: small, eth: small } })))
      expect(host.textContent).toContain('+<0.01%')
      expect(host.textContent).not.toContain('+0.00%')
      expect(host.querySelectorAll('.ant-btn[aria-pressed]')).toHaveLength(3)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('renders all asset lines, preserves gaps and keeps at least one legend visible', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points.map((point, index) => ({ ...point, returnPercent: index === 1 ? null : point.returnPercent })), eth: points } })))
      expect(host.querySelectorAll('[data-asset-line]')).toHaveLength(3)
      expect([...host.querySelectorAll('[data-asset-line]')].every(path => !path.hasAttribute('stroke-dasharray'))).toBe(true)
      expect(host.querySelector('[data-asset-line="btc"]')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
      const buttons = [...host.querySelectorAll<HTMLButtonElement>('[aria-pressed]')]
      await act(async () => { buttons[0].click(); buttons[1].click() })
      expect(buttons[2].disabled).toBe(true)
      // 轴刻度是紧凑口径（同日 HH:mm、跨日 MM-DD HH:mm），时区不再每个刻度印一遍（用户 2026-11-25）。
      const tickText = [...host.querySelectorAll('.mi-cross-asset__ticks time')].map((tick) => tick.textContent ?? '')
      expect(tickText.length).toBeGreaterThan(0)
      expect(tickText.every((label) => !label.includes('GMT') && !label.includes('2026-'))).toBe(true)
      expect(tickText[0]).toContain('12:00')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('clamps a right-edge tooltip while keeping the crosshair on the actual row and supports keyboard inspection', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } })))
      const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 } as DOMRect)
      await act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX: 400, clientY: 199, bubbles: true })))
      expect(host.querySelector<HTMLElement>('[data-crosshair]')?.style.left).toBe('100%')
      const tooltip = host.querySelector<HTMLElement>('[role="tooltip"]')!
      expect(parseFloat(tooltip.style.left)).toBeLessThanOrEqual(182)
      expect(parseFloat(tooltip.style.top)).toBeLessThanOrEqual(64)
      expect(tooltip.textContent).toContain('12:10')
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:05')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('measures the tooltip against the chart column, not against the plot area', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } })))
      const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      const area = host.querySelector<HTMLElement>('.mi-cross-asset__chart-area')!
      // 行高 44 之后绘图区只有 104–171，而那一栏（图框 + 刻度）比它多一行刻度：
      // 浮层按绘图区算会被裁掉 25–27 像素（用户 2026-11-23 真机）。
      plot.getBoundingClientRect = () => ({ left: 0, top: 10, width: 400, height: 200 } as DOMRect)
      area.getBoundingClientRect = () => ({ left: -30, top: 0, width: 460, height: 300 } as DOMRect)
      await act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX: 400, clientY: 209, bubbles: true })))
      const tooltip = host.querySelector<HTMLElement>('[role="tooltip"]')!
      // 结构：浮层挂在那一栏里，不在绘图区里（挂绘图区就会被绘图区裁掉）。
      expect(tooltip.parentElement).toBe(area)
      expect(plot.querySelector('[role="tooltip"]')).toBeNull()
      expect(area.querySelector('.mi-cross-asset__chart-frame')).not.toBeNull()
      expect(area.querySelector('.mi-cross-asset__ticks')).not.toBeNull()
      // 纵向按 300 的栏算：min(10 + 199 + 12, 300 − 128 − 8) = 164；按绘图区算会是 64。
      expect(parseFloat(tooltip.style.top)).toBe(164)
      // 横向仍按绘图区算，再加上绘图区在栏里的左偏移（30）：178 + 30 = 208。
      expect(parseFloat(tooltip.style.left)).toBe(208)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('keeps every sample across the entire plot with no reserved label area', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } })))
      const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 } as DOMRect)
      const path = host.querySelector('[data-asset-line="index"]')!.getAttribute('d')!
      const coordinates = [...path.matchAll(/[ML]([\d.]+),/g)].map(match => Number(match[1]) / 1000 * 400)
      expect(coordinates).toEqual([0, 200, 400])
      expect([...host.querySelectorAll<HTMLElement>('.mi-cross-asset__ticks time')].map(tick => tick.style.left)).toEqual(['0%', '50%', '100%'])
      await act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:05')
      await act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX: 350, bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:10')
      expect(host.querySelector<HTMLElement>('[data-crosshair]')?.style.left).toBe('100%')
      expect(host.querySelector('[data-end-label]')).toBeNull()
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:00')
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
      expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('12:05')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('gives edge ticks a bounded label box instead of shrink-to-fit width', () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      act(() => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } })))
      const ticks = [...host.querySelectorAll<HTMLElement>('.mi-cross-asset__ticks time')]
      expect(ticks).toHaveLength(3)
      expect(ticks.map(tick => tick.style.left)).toEqual(['0%', '50%', '100%'])
      expect(ticks.at(-1)?.textContent).toContain('12:10')
    } finally { act(() => root.unmount()); host.remove() }
  })

  it('protects the production tick width rule against max-width-only regression', () => {
    const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cross-asset/CrossAssetObservationPanel.css'), 'utf8')
    const rule = css.match(/\.mi-cross-asset__ticks time\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('box-sizing: border-box')
    expect(rule).toContain('width: calc(100% / var(--mi-cross-asset-tick-count))')
    expect(rule).not.toContain('max-width:')
  })

  it('does not right-anchor a closed tick that is left of a late forming tail', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const short = points.slice(0, 2)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: short, btc: short, eth: short }, forming: { index: { at: '2026-09-14T13:03:03.789Z', returnPercent: 3 }, btc: null, eth: null } })))
      const ticks = [...host.querySelectorAll<HTMLElement>('.mi-cross-asset__ticks time')]
      expect(ticks.length).toBeLessThan(2)
      expect(ticks.every(tick => tick.style.transform !== 'translateX(-100%)')).toBe(true)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it.each([1, 2])('maps %s closed samples and the actual closed tick independently of a later forming point', async count => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const short = points.slice(0, count)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: short, btc: short, eth: short } })))
      expect(host.querySelector('[data-asset-line="index"]')?.getAttribute('d')).toContain(count === 1 ? 'M500,' : 'L1000,')
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: short, btc: short, eth: short }, forming: { index: { at: points[2].at, returnPercent: 3 }, btc: null, eth: null } })))
      expect(host.querySelector('[data-forming-line="index"] circle')?.getAttribute('cx')).toBe('1000')
      const ticks = [...host.querySelectorAll<HTMLElement>('.mi-cross-asset__ticks time')]
      expect(ticks.at(-1)?.style.left).toBe(count === 1 ? '0%' : '50%')
      expect(ticks.at(-1)?.textContent).toContain(count === 1 ? '12:00' : '12:05')
    } finally { await act(async () => root.unmount()); host.remove() }
  })
})

/**
 * 缩放与平移（用户 2026-11-27）：「两指放大就能放大 chart 图标区间来看得更清楚」，并且**同起点收益率
 * 的口径不变**——放大只裁可见范围，曲线读的仍是「距整段窗口起点涨了多少」。
 *
 * 钉四件事：① 滚轮 / 捏合（不带修饰键的 wheel 与浏览器合成的 ctrl+wheel）都以光标为锚放大，且拦下
 * 页面滚动；② 放大不改数值：同一个时刻在放大前后报的百分比相同；③ 边界：最宽回到整段、最窄留四个
 * 采样间隔；④ 键盘与非鼠标入口：`+` / `-` / `0` 与双击复位，Shift+左右平移。
 */
describe('cross-asset return chart: zoom and pan', () => {
  const many = Array.from({ length: 25 }, (_, index) => ({
    at: new Date(Date.parse('2026-09-14T12:00:00.000Z') + index * 5 * 60_000).toISOString(),
    returnPercent: Math.round(Math.sin(index / 3) * 100) / 100
  }))
  const curves = { index: many, btc: many, eth: many }
  const path = (host: HTMLElement) => host.querySelector('[data-asset-line="index"]')?.getAttribute('d')
  const tooltip = (host: HTMLElement) => host.querySelector('[role="tooltip"]')?.textContent ?? ''

  async function mountChart(extra: Partial<Parameters<typeof CrossAssetReturnChart>[0]> = {}) {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves, ...extra })))
    const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
    // happy-dom 里量不到布局：给一个真实尺寸，比例才不是 0。
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 } as DOMRect)
    return {
      host, plot,
      wheel: async (init: WheelEventInit) => {
        // 默认按**捏合**送（浏览器把触控板两指捏合送成 `ctrlKey` 的 wheel）；要验「页面自己滚」时
        // 显式传 `ctrlKey: false`。
        const event = new WheelEvent('wheel', { ctrlKey: true, bubbles: true, cancelable: true, ...init })
        // happy-dom 的 `WheelEvent` 构造器不吃 `clientX`/`clientY`（读出来是 undefined），
        // 而缩放锚点正是按它算的——显式写上，才量得到「以指针为锚」。
        Object.defineProperty(event, 'ctrlKey', { value: init.ctrlKey ?? true })
        Object.defineProperty(event, 'clientX', { value: init.clientX ?? 200 })
        Object.defineProperty(event, 'clientY', { value: init.clientY ?? 100 })
        await act(async () => plot.dispatchEvent(event))
        return event
      },
      move: async (clientX: number) => act(async () => plot.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY: 100, bubbles: true }))),
      key: async (key: string, shiftKey = false) => act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }))),
      unmount: async () => { await act(async () => root.unmount()); host.remove() }
    }
  }

  it('zooms on a pinch only, and lets a plain two-finger scroll fall through to the page', async () => {
    const chart = await mountChart()
    try {
      const before = path(chart.host)
      // 两指平移 / 鼠标滚轮：这是「滚页面」，图上一点都不许动，也不许拦。用户 2026-11-27 真机报的
      // 就是这一条——拦下来以后页面滚不动、图反而乱缩。
      const plain = await chart.wheel({ deltaY: -6, ctrlKey: false })
      expect(plain.defaultPrevented).toBe(false)
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      expect(path(chart.host)).toBe(before)

      // 捏合：浏览器把它送成带 ctrlKey 的 wheel（读者不用按任何修饰键）。拦下并放大，锚点在指针。
      const pinch = await chart.wheel({ deltaY: -6, ctrlKey: true })
      expect(pinch.defaultPrevented).toBe(true)
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
      expect(path(chart.host)).not.toBe(before)
    } finally { await chart.unmount() }
  })

  it('keeps the from-window-start reading: the same instant reports the same percent before and after zoom', async () => {
    const chart = await mountChart()
    try {
      // 锚点选正中间：放大后这个时刻仍在指针下面，可以直接比。
      await chart.move(200)
      const before = tooltip(chart.host)
      expect(before).not.toBe('')
      await chart.wheel({ deltaY: -6, ctrlKey: true })
      await chart.move(200)
      const after = tooltip(chart.host)
      expect(after).toBe(before)
      // 竖轴跟着可见区间重算：曲线的形状变了（否则放大等于没放大）。
      expect(chart.host.querySelector('.mi-cross-asset__y-axis')?.textContent).not.toBe('')
    } finally { await chart.unmount() }
  })

  it('never zooms past the whole window or below four samples, and comes back to the full range', async () => {
    const chart = await mountChart()
    try {
      const full = path(chart.host)
      // 全窗时往外滚：不动。
      await chart.wheel({ deltaY: 6, ctrlKey: true })
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      for (let step = 0; step < 30; step += 1) await chart.wheel({ deltaY: -6, ctrlKey: true })
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
      // 最窄留四个采样间隔：25 个点仍要有可见的跨度，不是一根竖线。
      const ticks = [...chart.host.querySelectorAll('.mi-cross-asset__ticks time')]
      expect(ticks.length).toBeGreaterThan(0)
      expect(new Set(ticks.map(tick => tick.textContent)).size).toBeGreaterThan(1)
      // 滚回去：回到整段，曲线与最初逐字相同。
      for (let step = 0; step < 60; step += 1) await chart.wheel({ deltaY: 6, ctrlKey: true })
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      expect(path(chart.host)).toBe(full)
    } finally { await chart.unmount() }
  })

  it('resets on double click, and gives keyboard users the same three gestures', async () => {
    const chart = await mountChart()
    try {
      await chart.wheel({ deltaY: -6, ctrlKey: true })
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
      await act(async () => chart.plot.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')

      await chart.key('+')
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
      const zoomed = path(chart.host)
      // Shift+方向键平移：视窗挪动，曲线跟着变。
      await chart.key('ArrowRight', true)
      expect(path(chart.host)).not.toBe(zoomed)
      await chart.key('0')
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
    } finally { await chart.unmount() }
  })

  it('pans by dragging, and only after the pointer really moves', async () => {
    const chart = await mountChart()
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { clientX, clientY: 100, bubbles: true, cancelable: true })
      // happy-dom 的 MouseEvent 也不吃 clientX；拖动是靠它算位移的。
      Object.defineProperty(event, 'clientX', { value: clientX })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      return event
    }
    try {
      await chart.wheel({ deltaY: -6, ctrlKey: true })
      const before = path(chart.host)
      // 3px 以内算点击：不进入拖动，日历竖线才点得开。
      await act(async () => chart.plot.dispatchEvent(pointer('pointerdown', 200)))
      await act(async () => chart.plot.dispatchEvent(pointer('pointermove', 198)))
      expect(chart.plot.getAttribute('data-dragging')).toBe('false')
      expect(path(chart.host)).toBe(before)
      // 真挪了 60px：视窗跟着走，曲线跟着换。
      await act(async () => chart.plot.dispatchEvent(pointer('pointermove', 140)))
      expect(chart.plot.getAttribute('data-dragging')).toBe('true')
      expect(path(chart.host)).not.toBe(before)
      await act(async () => chart.plot.dispatchEvent(pointer('pointerup', 140)))
      expect(chart.plot.getAttribute('data-dragging')).toBe('false')
    } finally { await chart.unmount() }
  })

  it('keeps the calendar event lines clickable: a press without movement is not a drag', async () => {
    const onSelectEvent = vi.fn()
    const events = [{ atMs: Date.parse(many[5]!.at), events: [], label: '发布', published: true, sources: 1, identityUnconfirmed: false }]
    const chart = await mountChart({ events, onSelectEvent })
    try {
      const button = chart.host.querySelector<HTMLElement>('[data-event-line]')!
      await act(async () => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true })))
      await act(async () => button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true })))
      await act(async () => button.click())
      expect(onSelectEvent).toHaveBeenCalledTimes(1)
      expect(chart.plot.getAttribute('data-dragging')).toBe('false')
    } finally { await chart.unmount() }
  })

  it('drops the calendar event lines that fall outside the zoomed window', async () => {
    const events = [
      { atMs: Date.parse(many[0]!.at), events: [], label: '开盘', published: true, sources: 1, identityUnconfirmed: false },
      { atMs: Date.parse(many.at(-1)!.at), events: [], label: '收盘', published: true, sources: 1, identityUnconfirmed: false }
    ]
    const chart = await mountChart({ events })
    try {
      expect(chart.host.querySelectorAll('[data-event-line]')).toHaveLength(2)
      // 以右缘为锚放大：最左边那条事件落到视窗外，竖线不再画。
      await chart.wheel({ deltaY: -6, ctrlKey: true, clientX: 399 })
      const remaining = [...chart.host.querySelectorAll('[data-event-line]')].map(line => line.getAttribute('data-event-line'))
      expect(remaining).not.toContain(String(events[0]!.atMs))
    } finally { await chart.unmount() }
  })
})
