// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { marketWatchText } from '@capabilities/market-watch/ui'
import {
  chartLinesHiddenBy,
  CrossAssetReturnChart,
  type CrossAssetChartLineId
} from '@capabilities/market-watch/ui'

const text = {
  ...marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset,
  // 面板在调用点补上宏观两条线的名字（真实调用点同样如此）。
  macroAssets: { dxy: '美元', gold: '黄金' }
}
const point = (at: string, returnPercent: number) => ({ at, returnPercent })
const curve = [point('2026-07-16T01:00:00.000Z', 0), point('2026-07-16T02:00:00.000Z', 0.4)]
const curves = { index: curve, btc: curve, eth: curve } as never
const macroCurves = { dxy: curve, gold: curve } as never

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function render(hiddenLines: readonly CrossAssetChartLineId[]) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(
      createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(CrossAssetReturnChart, {
          curves,
          macroCurves,
          hiddenLines,
          text
        } as never)
      })
    )
  })
  return host
}

describe('cross-asset chart follows the cells that feed it', () => {
  it('draws every line when no cell is off', () => {
    const host = render([])
    expect([...host.querySelectorAll('.mi-cross-asset__legend button')].map((button) => button.textContent)).toEqual([
      text.assets.index,
      text.assets.btc,
      text.assets.eth,
      text.macroAssets.dxy,
      text.macroAssets.gold
    ])
  })

  it('drops the line and its legend entry together, and keeps the others', () => {
    // 线画在 ECharts 里，图例是它与「哪些线可见」的同一个判据（`visible` 同时驱动两边）：
    // 断图例就是断这条线还在不在图上，不用去读库内部的 SVG 结构。
    const host = render(['index'])
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="index"]')).toBeNull()
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="btc"]')).not.toBeNull()
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="eth"]')).not.toBeNull()
  })

  it('keeps a composite line while any cell behind it is still on', () => {
    // 美元那条线背后是主源 + 备用源两个格：只有两个都关掉才会出现在 `hiddenLines` 里。
    // 传进来的行 id 只有真正关掉的；这里钉两件事——线能按 id 去掉，映射不把非曲线行算进来。
    expect(chartLinesHiddenBy(['us10y', 'realRate'])).toEqual([])
    expect(chartLinesHiddenBy(['dxy'])).toEqual(['dxy'])
    const host = render(chartLinesHiddenBy(['dxy']))
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="dxy"]')).toBeNull()
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="gold"]')).not.toBeNull()
    expect(host.querySelector('.mi-cross-asset__legend [data-asset="index"]')).not.toBeNull()
  })
})
