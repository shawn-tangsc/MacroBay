// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { CockpitDualAxisChart, DUAL_AXIS_FALLBACK_WIDTH } from './CockpitDualAxisChart'

/**
 * 双轴图的宽度跟着容器走（界面设计 2026-12-09 拒签第 4 条）。
 *
 * 原来写死 768：800 宽的抽屉对得上，窄一档就整幅越出。这条用例给一个窄宽（640），断两件事：
 * 坐标系宽度等于量到的宽度、**没有 viewBox 越界**（绘图区右缘 + 右侧标注区都不出画布）。
 */
const TEXT = { notConnected: '未接', oiLabel: '持仓名义额', fundingLabel: '资金费率' }

const series = (count: number, from: number) => Array.from({ length: count }, (_, index) => ({
  observedAt: new Date(Date.UTC(2026, 11, 9, 0, 0) + index * 3_600_000).toISOString(),
  notionalUsd: from + index * 1e7
}))

const fundingSeries = (count: number) => Array.from({ length: count }, (_, index) => ({
  observedAt: new Date(Date.UTC(2026, 11, 9, 0, 0) + index * 3_600_000).toISOString(),
  ratePercent: index % 2 === 0 ? 0.0062 : -0.0031
}))

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
})

function measured(width: number): void {
  const isBox = (node: Element): boolean => node.classList.contains('mi-cockpit-drawer__chart-box')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isBox(this) ? width : 0 }
  })
}

async function mount(width: number): Promise<HTMLElement> {
  measured(width)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(CockpitDualAxisChart, {
      oi: series(24, 8.9e9), funding: fundingSeries(8), window: '24h', text: TEXT, height: 160
    }))
  })
  return host
}

describe('双轴图按容器实测宽度画', () => {
  it('窄档（640）：坐标系宽度 = 量到的宽度，不是写死的 768', async () => {
    const host = await mount(640)
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 640 160')
    // 兜底值只用于量不到的时候。
    expect(DUAL_AXIS_FALLBACK_WIDTH).toBe(768)
  })

  it('窄档：图里每一处 x 都不越出画布（含右侧现值标注）', async () => {
    const host = await mount(640)
    const svg = host.querySelector('svg')!
    const viewWidth = Number(svg.getAttribute('viewBox')!.split(' ')[2])
    expect(viewWidth).toBe(640)

    // 线：每个点的 x 都在 [0, width] 内。
    for (const path of svg.querySelectorAll('path')) {
      const d = path.getAttribute('d') ?? ''
      for (const match of d.matchAll(/[ML](-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)) {
        const x = Number(match[1])
        expect(x, `x=${x} 越出 0..${viewWidth}`).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(viewWidth)
      }
    }
    // 零线：终点不越过绘图区右缘。
    const zero = svg.querySelector('.mi-cockpit-drawer__zero')!
    expect(Number(zero.getAttribute('x2'))).toBeLessThanOrEqual(viewWidth)
  })

  it('量不到时退回兜底宽度，仍然画得出来（静态渲染/首帧）', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(CockpitDualAxisChart, {
        oi: series(24, 8.9e9), funding: fundingSeries(8), window: '24h', text: TEXT
      }))
    })
    expect(host.querySelector('svg')!.getAttribute('viewBox')).toBe(`0 0 ${DUAL_AXIS_FALLBACK_WIDTH} 160`)
  })
})
