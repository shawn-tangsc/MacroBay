import { describe, expect, it } from 'vitest'

import type { FearGreedSeriesPoint } from '../../../../contracts/intelligenceQueryContracts'
import { CHART_PALETTE_FIXTURE } from './defensivePremiumChartPalette.fixture'
import { fearGreedChartOption } from './defensivePremiumChartOptions'
import { CHART_FONTS_FALLBACK } from './defensivePremiumChartTheme'
import { buildVolatilityOverlay, VOLATILITY_AXIS_STEP } from './defensivePremiumVolatility'

const day = (value: string): string => value

const fearGreed = (pairs: ReadonlyArray<readonly [string, number]>): FearGreedSeriesPoint[] =>
  [...pairs].reverse().map(([dayLabel, score]) => ({
    day: dayLabel, observedAt: `${dayLabel}T00:00:00.000Z`, score, bucket: 'extreme-fear'
  }))

const vixAvailable = (pairs: ReadonlyArray<readonly [string, number]>) => ({
  state: 'available' as const,
  unit: 'index' as const,
  latestDay: pairs[pairs.length - 1]![0],
  readings: [...pairs].reverse().map(([dayLabel, value]) => ({ day: dayLabel, value }))
})

describe('叠线的归一化与轴（用户 2026-12-13：单轴、起点 = 100）', () => {
  const window = [
    ['2026-12-03', 13], ['2026-12-04', 6], ['2026-12-07', 6], ['2026-12-08', 7],
    ['2026-12-09', 5], ['2026-12-10', 5]
  ] as const
  const vix = [['2026-12-03', 18.46], ['2026-12-04', 21.67], ['2026-12-07', 23.26], ['2026-12-08', 21.83], ['2026-12-09', 20.73], ['2026-12-10', 26.23]] as const

  it('starts both lines at 100 on the first day they share, not on a hard-coded date', () => {
    const overlay = buildVolatilityOverlay({ fearGreed: fearGreed(window), vix: vixAvailable(vix) })
    expect(overlay).toBeDefined()
    expect(overlay!.days[0]).toBe('2026-12-03')
    expect(overlay!.fearGreed[0]).toBe(100)
    expect(overlay!.vix[0]).toBe(100)
    // 恐惧贪婪 13→5 归一化 100→38.5；VIX 18.46→26.23 归一化 100→142.1（与定稿同一组数）
    expect(overlay!.fearGreed.at(-1)).toBe(38.5)
    expect(overlay!.vix.at(-1)).toBe(142.1)
    expect(overlay!.legend).toMatchObject({ from: 18.46, to: 26.23, changePercent: 42.1, asOf: '2026-12-10' })
  })

  it('derives the axis from the data: it moves when the data moves', () => {
    const overlay = buildVolatilityOverlay({ fearGreed: fearGreed(window), vix: vixAvailable(vix) })
    const flattened = [...overlay!.fearGreed, ...overlay!.vix].filter((value): value is number => value !== null)
    expect(overlay!.axisMin).toBe(Math.floor(Math.min(...flattened) / VOLATILITY_AXIS_STEP) * VOLATILITY_AXIS_STEP)
    expect(overlay!.axisMax).toBe(Math.ceil(Math.max(...flattened) / VOLATILITY_AXIS_STEP) * VOLATILITY_AXIS_STEP)

    // 反证：把 VIX 抬到 60（≈ 325），轴上限必须跟着变大——写死常量这里就红。
    const spiked = buildVolatilityOverlay({
      fearGreed: fearGreed(window),
      vix: vixAvailable([...vix.slice(0, -1), ['2026-12-10', 60]] as const)
    })
    expect(spiked!.axisMax).toBeGreaterThan(overlay!.axisMax)
  })

  it('draws nothing at all when VIX is empty or unreadable', () => {
    expect(buildVolatilityOverlay({ fearGreed: fearGreed(window), vix: { state: 'empty' } })).toBeUndefined()
    expect(buildVolatilityOverlay({
      fearGreed: fearGreed(window), vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' }
    })).toBeUndefined()
  })

  it('leaves a weekend hole as null instead of carrying the previous value forward', () => {
    // 12-05/06 是周末：VIX 没有行，那两天必须是 null，不是沿用 12-04 的 21.67。
    const overlay = buildVolatilityOverlay({
      fearGreed: fearGreed([['2026-12-04', 6], ['2026-12-05', 6], ['2026-12-06', 6], ['2026-12-07', 6]]),
      vix: vixAvailable([['2026-12-04', 21.67], ['2026-12-07', 23.26]])
    })
    expect(overlay!.vix).toEqual([100, null, null, expect.any(Number)])
  })

  it('gives the chart one multiple axis and two series — no second axis, no 50 reference line', () => {
    const overlay = buildVolatilityOverlay({ fearGreed: fearGreed(window), vix: vixAvailable(vix) })
    const option = fearGreedChartOption({
      points: fearGreed(window), palette: CHART_PALETTE_FIXTURE, fonts: CHART_FONTS_FALLBACK, overlay
    })
    const series = option.series as ReadonlyArray<Record<string, unknown>>
    expect(series).toHaveLength(2)
    expect(series.map(entry => entry.name)).toEqual(['恐惧与贪婪', 'VIX'])
    expect(series[0]!.markLine).toBeUndefined()
    const yAxis = option.yAxis as Record<string, unknown>
    expect(yAxis.min).toBe(overlay!.axisMin)
    expect(yAxis.max).toBe(overlay!.axisMax)
    // 只有一根轴：option 里不存在第二个 yAxis 数组 / 第二套 grid。
    expect(Array.isArray(option.yAxis)).toBe(false)
  })
})
