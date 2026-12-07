// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { FootprintDensityResult } from '../../../../contracts/footprintDensity'
import { PositioningFootprintChart } from './PositioningFootprintChart'

/**
 * 轴的摆位（用户 2026-12-07 真机：「x 轴为什么放在右边？」）。
 *
 * 当时价格刻度跟着「最粗」的标注一起挤在右边，左侧空着；底部也没有量纲，横向量只有悬停才看得见。
 * 三条判据：价格刻度贴左、右侧只留标注且不被裁、底部有量轴并写清单位。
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

async function render(width = 900, height = 240): Promise<HTMLElement> {
  measured(width, height)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(PositioningFootprintChart, { result, asset: 'btc' as const, text }))
  })
  return container
}

describe('足迹图的轴', () => {
  it('价格刻度在左（与上面那张持仓图同一侧），右侧空出来放标注', async () => {
    const container = await render()
    const axisX = Number(container.querySelector('.mi-positioning-footprint__axis')!.getAttribute('x1'))
    const ticks = [...container.querySelectorAll('.mi-positioning-footprint__tick')]
    expect(ticks.length).toBeGreaterThan(0)
    for (const tick of ticks) {
      expect(Number(tick.getAttribute('x'))).toBeLessThan(axisX)
      expect(tick.getAttribute('text-anchor')).toBe('end')
    }
  })

  it('底部有量轴：至少两个刻度，且写清单位是哪个币', async () => {
    const container = await render()
    const ticks = [...container.querySelectorAll('[data-volume-tick]')]
    expect(ticks.length).toBeGreaterThanOrEqual(2)
    for (const tick of ticks) {
      expect(tick.textContent ?? '').toContain(text.assets.btc)
    }
    // 刻度在图的底边之内，不压到柱子上。
    const y = Number(ticks[0]!.getAttribute('y'))
    expect(y).toBeGreaterThan(240 - 32)
  })

  it('「最粗」那条标签完整落在视口内（右端不超出宽度）', async () => {
    const container = await render()
    const label = container.querySelector('.mi-positioning-footprint__widest-label')!
    const x = Number(label.getAttribute('x'))
    // 界面设计实测这条串 93.86px（9px 等宽）；留 94px 判断右端是否越界。
    expect(x + 94).toBeLessThanOrEqual(900)
  })
})
