// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { FootprintDensityResult } from '../../../../contracts/footprintDensity'
import { PositioningFootprintChart } from './PositioningFootprintChart'

/**
 * 窄窗口（用户 2026-12-07 截图：足迹图只剩标签和清算带，柱子没了）。
 *
 * 根因是几何里把 `right` 钳成 `left + 1`：右边距为了放「最粗 44,400–44,700」这条长标签加到了 112px，
 * 窗口一窄 `width − 112` 小于左边距，绘图区被钳成 1px，柱子宽度全为 0。
 * 现在按「先保绘图区、再缩标签」分配：绘图区保底 160px，标签放不下就压短、再放不下就收起。
 */
const hour = 3_600_000
const band = (lowPrice: number, highPrice: number, buyVolume: number, sellVolume: number) =>
  ({ lowPrice, highPrice, buyVolume, sellVolume })

const result: Extract<FootprintDensityResult, { state: 'available' }> = {
  state: 'available',
  asOf: '2026-12-07T10:00:00.000Z',
  windowMs: 7 * 24 * hour,
  barMs: hour,
  bars: 168,
  bands: {
    btc: [
      band(43_800, 44_100, 100, 80),
      band(44_100, 44_400, 2_000, 1_100),
      band(44_400, 44_700, 66_000, 66_361),
      band(44_700, 45_000, 900, 700)
    ],
    eth: [band(1_400, 1_420, 4_000_000, 592_118)]
  }
}

const text = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

function measured(width: number, height: number): void {
  const isPlot = (node: Element): boolean => node.classList.contains('mi-positioning-footprint__plot')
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
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

async function render(width: number): Promise<HTMLElement> {
  measured(width, 240)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(PositioningFootprintChart, { result, asset: 'btc' as const, text }))
  })
  return container
}

const barWidths = (container: HTMLElement): number[] =>
  [...container.querySelectorAll('.mi-positioning-footprint__buy, .mi-positioning-footprint__sell')]
    .map((rect) => Number(rect.getAttribute('width')))

describe('足迹图在窄窗口下仍然能看', () => {
  it('320px：绘图区保住保底宽度（半幅 >= 80），每根柱都有宽度', async () => {
    const container = await render(320)
    const axisX = Number(container.querySelector('.mi-positioning-footprint__axis')!.getAttribute('x1'))
    const firstTick = container.querySelector('.mi-positioning-footprint__tick')!
    expect(axisX - Number(firstTick.getAttribute('x'))).toBeGreaterThanOrEqual(80)
    expect(barWidths(container).every((width) => width > 0)).toBe(true)
  })

  it('900px：最粗标签完整，右端不超出宽度', async () => {
    const container = await render(900)
    const label = container.querySelector('.mi-positioning-footprint__widest-label')!
    expect(label.textContent ?? '').toContain('–')
    expect(Number(label.getAttribute('x')) + 94).toBeLessThanOrEqual(900)
  })

  it('200px：标注先让位，绘图区仍保底——不许把绘图区挤成一条线', async () => {
    // 用户截图那档：窗口一窄，`width − 112` 小于左边距，旧的钳法把绘图区压成 1px。
    const container = await render(200)
    const axisX = Number(container.querySelector('.mi-positioning-footprint__axis')!.getAttribute('x1'))
    const firstTick = container.querySelector('.mi-positioning-footprint__tick')!
    expect(axisX - Number(firstTick.getAttribute('x'))).toBeGreaterThanOrEqual(60)
    expect(barWidths(container).every((width) => width > 0)).toBe(true)
  })

  it('240px：长标签收起（图上不再出现区间串），柱子仍在', async () => {
    const container = await render(240)
    const labels = [...container.querySelectorAll('.mi-positioning-footprint__widest-label, .mi-positioning-footprint__liquidation-label')]
    for (const label of labels) expect(label.textContent ?? '').not.toContain('–')
    expect(barWidths(container).every((width) => width > 0)).toBe(true)
  })

  it('量轴在窄屏也别丢：至少两个刻度且带单位', async () => {
    const container = await render(320)
    const ticks = [...container.querySelectorAll('[data-volume-tick]')]
    expect(ticks.length).toBeGreaterThanOrEqual(2)
    for (const tick of ticks) expect(tick.textContent ?? '').toContain(text.assets.btc)
  })
})
