import { describe, expect, it } from 'vitest'

import { crossAssetChartOption, formatReturnPercent, type CrossAssetChartInput } from './crossAssetReturnChartOptions'

/**
 * 选项是**纯函数**：数据进、option 出。所以这里断的是「画什么」，不是「DOM 里长什么样」——
 * 后者只是在测某个 class 出现过，改一次实现就假绿一次。
 */
const theme: CrossAssetChartInput['theme'] = {
  palette: {
    text: '#eee', muted: '#999', grid: '#333', surface: '#111',
    lines: { index: '#1', btc: '#2', eth: '#3', dxy: '#4', gold: '#5' }
  },
  fonts: { body: 12, meta: 11 }
}
const labels = ['12:00', '12:05', '12:10', '12:15']
const instants = ['2026-09-14 12:00:00 GMT+8', '2026-09-14 12:05:00 GMT+8', '2026-09-14 12:10:00 GMT+8', '2026-09-14 12:15:00 GMT+8']
const copy = { noData: '无数据', forming: '实时未闭合' }

function option(overrides: Partial<CrossAssetChartInput> = {}) {
  return crossAssetChartOption({
    labels, instants,
    series: [
      { id: 'index', name: '纳斯达克 100', color: '#1', values: [0, 0.5, -0.25, 0.75] },
      { id: 'btc', name: 'BTC', color: '#2', values: [0, null, -0.5, 1.25], formingIndex: 3 }
    ],
    zoom: { start: 0, end: 100 },
    theme, copy,
    ...overrides
  })
}

type AnyParam = { seriesId?: string; seriesName?: string; value?: unknown; dataIndex?: number; color?: string }
const formatterOf = (built: ReturnType<typeof option>) => (built.tooltip as { formatter: (params: unknown) => string }).formatter
const seriesOf = (built: ReturnType<typeof option>) => built.series as readonly { id?: string; data?: unknown; connectNulls?: boolean; lineStyle?: { type?: string }; showSymbol?: boolean; symbol?: string; markLine?: unknown }[]

describe('同起点收益率图的选项', () => {
  it('formats a return with a sign, two decimals, and the sub-basis-point case', () => {
    expect(formatReturnPercent(0)).toBe('0.00%')
    expect(formatReturnPercent(0.5)).toBe('+0.50%')
    expect(formatReturnPercent(-1.25)).toBe('−1.25%')
    // 接近 0 但不为 0：写「<0.01%」而不是「0.00%」，否则读者以为真的是 0。
    expect(formatReturnPercent(0.004)).toBe('+<0.01%')
    expect(formatReturnPercent(-0.004)).toBe('−<0.01%')
  })

  it('plots every line with the same-start values it was given, and breaks the line where a day has no value', () => {
    const built = option()
    const series = seriesOf(built)
    // 两条线（第二条带虚线尾）→ 三条系列；同起点收益率**原样**进 data，不重算。
    expect(series.map(entry => entry.id)).toEqual(['index', 'btc', 'btc·forming'])
    expect(series[0]!.data).toEqual([0, 0.5, -0.25, 0.75])
    // 没有可比数据的那天是断点：不连、不补 0。
    expect(series[1]!.data).toEqual([0, null, -0.5, 1.25])
    expect(series[0]!.connectNulls).toBe(false)
  })

  it('draws the unclosed tail as a dashed segment with a dot, and only on that leg', () => {
    const series = seriesOf(option())
    const dashed = series[2]!
    // 只有「最后一格 + 前一格」有值：虚线段就是这一段。
    expect(dashed.data).toEqual([null, null, -0.5, 1.25])
    expect(dashed.lineStyle?.type).toBe('dashed')
    expect(dashed.showSymbol).toBe(true)
    expect(dashed.symbol).toBe('circle')
    // 实线那条不带圆点：圆点是「还在形成」的信号，普通折线不画。
    expect(series[0]!.showSymbol).toBe(false)
  })

  it('keeps one zero line, on the first series only', () => {
    const series = seriesOf(option())
    expect(series[0]!.markLine).toMatchObject({ silent: true, data: [{ yAxis: 0 }] })
    expect(series[1]!.markLine).toBeUndefined()
  })

  it('reads time, every line and the missing-value word in the tooltip, and marks the unclosed instant', () => {
    const format = formatterOf(option())
    const html = format([
      { seriesId: 'index', seriesName: '纳斯达克 100', value: 0.5, dataIndex: 1, color: '#1' },
      { seriesId: 'btc', seriesName: 'BTC', value: null, dataIndex: 1, color: '#2' }
    ] as AnyParam[])
    expect(html).toContain(instants[1])
    expect(html).toContain('纳斯达克 100')
    expect(html).toContain('+0.50%')
    // 没有可比数据的那天写「无数据」，不写 0。
    expect(html).toContain(copy.noData)
    // 悬停在未闭合那一格：浮层头多说一句。
    const forming = format([{ seriesId: 'btc', seriesName: 'BTC', value: 1.25, dataIndex: 3, color: '#2' }] as AnyParam[])
    expect(forming).toContain(copy.forming)
    // 虚线那条系列不再单独占一行：数值已经由它自己的线报过。
    const both = format([
      { seriesId: 'btc', seriesName: 'BTC', value: 1.25, dataIndex: 3, color: '#2' },
      { seriesId: 'btc·forming', seriesName: 'BTC', value: 1.25, dataIndex: 3, color: '#2' }
    ] as AnyParam[])
    expect(both.match(/BTC/gu)).toHaveLength(1)
  })

  it('zooms on a pinch only: the wheel stays with the page, and the window never gets narrower than three cells', () => {
    const zoom = (option().dataZoom as readonly Record<string, unknown>[])[0]!
    // 只认捏合（浏览器把两指捏合送成 ctrl+wheel）；两指平移与滚轮不带它，那是「滚页面」。
    expect(zoom.zoomOnMouseWheel).toBe('ctrl')
    expect(zoom.moveOnMouseWheel).toBe(false)
    // 拖动平移：读者按住拖就是挪视窗。
    expect(zoom.moveOnMouseMove).toBe(true)
    // 视窗外的点被过滤掉，竖轴才会跟着可见区间重算。
    expect(zoom.filterMode).toBe('filter')
    expect(zoom.minValueSpan).toBe(2)
    // 初始视窗由组件状态给（0–100 = 整段）。
    expect(zoom.start).toBe(0)
    expect(zoom.end).toBe(100)
  })
})

describe('相对强弱换人的标记', () => {
  const crossing = { label: '12:10', y: 0.4 }

  it('draws a hollow diamond on the first visible line, never a filled one', () => {
    const built = option({ crossings: [crossing] } as never)
    const series = seriesOf(built)
    const mark = (series[0] as { markPoint?: unknown }).markPoint as {
      silent?: boolean; symbol?: string; symbolSize?: number; label?: { show?: boolean }
      itemStyle?: { color?: string; borderColor?: string; borderWidth?: number }
      data?: readonly { name?: string; coord?: readonly (string | number)[] }[]
    }
    expect(mark).toBeDefined()
    expect(mark.silent).toBe(true)
    expect(mark.symbol).toBe('diamond')
    expect(mark.symbolSize).toBe(9)
    expect(mark.label?.show).toBe(false)
    // 空心：没有填充，只有描边；颜色来自 palette 的正文色。
    expect(mark.itemStyle).toMatchObject({ color: 'transparent', borderColor: theme.palette.text, borderWidth: 2 })
    expect(mark.data).toEqual([{ name: '12:10', coord: ['12:10', 0.4] }])
    // 只挂在第一条线上：每条线各挂一枚就是五个菱形。
    expect((series[1] as { markPoint?: unknown }).markPoint).toBeUndefined()
  })

  it('adds no markPoint when the window has no crossing', () => {
    const series = seriesOf(option())
    expect((series[0] as { markPoint?: unknown }).markPoint).toBeUndefined()
  })
})
