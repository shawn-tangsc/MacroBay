import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 页签不可见时**不干活**（壳层 2026-12-09 下发 `acb9daad6`）。
 *
 * 工作区页签全部常驻挂载，隐藏的那页照样随状态更新重渲染。跨资产图那只 effect 每跑一次都会
 * `echarts.init` + `setOption`（实测：切到 AI 页时主窗仍 1237MB、11–23% CPU），所以它是
 * 「不可见就不干活」的第一处。这条守卫钉的是**顺序**：
 *
 * - 必须读 `usePageVisibilityPaused()`；
 * - 判据必须在 `echarts.init(` **之前** return ——放在 init 之后等于图照建、只是不画，白干；
 * - `paused` 必须在 effect 依赖里 ——漏了它，切回可见时不会补那一次（会等到下一次数据变化）。
 */
const CHART = 'products/market-intelligence/desktop/features/industry/cross-asset/CrossAssetReturnChart.tsx'

describe('跨资产图在页签不可见时停工', () => {
  const source = readFileSync(resolve(process.cwd(), CHART), 'utf8')

  it('读页签可见性，并在 echarts.init 之前 return', () => {
    // 判据本体在 useChartVisibilityPause（体积门禁抽出去的），图表只消费它。
    const hook = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cross-asset/useChartVisibilityPause.ts'), 'utf8')
    expect(hook).toContain('usePageVisibilityPaused()')
    const pauseAt = source.indexOf('useChartVisibilityPause()')
    expect(pauseAt).toBeGreaterThan(-1)
    // 2026-12-10 滚动卡：再加一道「滚到附近才初始化」——屏外实例不 init、不跑全量 setOption。
    expect(source).toContain('useNearViewport(plotRef)')
    const initAt = source.indexOf('echarts.init(')
    expect(initAt).toBeGreaterThan(-1)
    const guardAt = source.indexOf('if (!shouldDraw) return undefined')
    expect(guardAt).toBeGreaterThan(pauseAt)
    // 判据必须落在 init 之前：否则实例照建，只是不画。
    expect(guardAt).toBeLessThan(initAt)
  })

  it('paused 在 effect 的依赖里，切回可见时会立刻补一次', () => {
    expect(source).toMatch(/\}, \[shouldDraw, /u)
  })

  it('停工不许顺手卸载或清状态：不出现 return null 式早退', () => {
    // 只允许在 effect 里早退；组件本身照样渲染（不可见时也要保持 DOM 与状态）。
    const earlyReturnNull = /if \(paused\) return null/u.test(source)
    expect(earlyReturnNull).toBe(false)
  })
})
