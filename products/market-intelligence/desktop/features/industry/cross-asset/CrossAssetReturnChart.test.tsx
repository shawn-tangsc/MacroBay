// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { CHART_MODULES, CrossAssetReturnChart, chartLinesHiddenBy } from './CrossAssetReturnChart'
import { CROSS_ASSET_CHART_GRID, crossAssetChartOption } from './crossAssetReturnChartOptions'
import type { CrossAssetEventLine } from './crossAssetEventLines'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

/** 展示时区由窗口级 provider 提供；测试固定 UTC，断言才与宿主时区无关。 */
const ScopedCrossAssetReturnChart = (props: Parameters<typeof CrossAssetReturnChart>[0]): React.ReactElement =>
  createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CrossAssetReturnChart, props) })

/** 25 个采样、每格 5 分钟：够密，缩放到最窄时竖轴仍有两格以上。 */
const points = Array.from({ length: 25 }, (_, index) => ({
  at: new Date(Date.parse('2026-09-14T12:00:00.000Z') + index * 5 * 60_000).toISOString(),
  returnPercent: Math.round(Math.sin(index / 3) * 100) / 100
}))
const text = {
  chart: '收益率', assets: { index: '纳斯达克 100', btc: 'BTC', eth: 'ETH' },
  macroAssets: { dxy: '美元 DXY', gold: '黄金 XAU' }, noData: '无数据', forming: '实时未闭合', lineNoComparableData: '本段无数据',
  eventLine: '事件', eventsCollapsed: '已折叠 {count} 条',
  eventLineIdentityUnconfirmed: '同一分钟里官方日历也有一条发布，没能确认是同一条，两边的名字都保留'
} satisfies Parameters<typeof CrossAssetReturnChart>[0]['text']

async function mount(props: Partial<Parameters<typeof CrossAssetReturnChart>[0]> = {}) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points }, ...props })))
  const plot = host.querySelector<HTMLElement>('[data-cross-asset-plot]')!
  const key = async (key: string, shiftKey = false) => act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })))
  return { host, plot, key, unmount: async () => { await act(async () => root.unmount()); host.remove() } }
}

const legendIds = (host: HTMLElement): (string | null)[] =>
  [...host.querySelectorAll('[data-asset]')].map(node => node.getAttribute('data-asset'))

/**
 * 这张图 2026-11-27 改成 ECharts（用户：「能用 echart 就用 echart」）。用例断两处：
 * ① **选项是纯函数**——几条线、断点、虚线尾、浮层文字、缩放口径都在 `crossAssetChartOption` 里，
 * 单独一套用例（`crossAssetReturnChartOptions.test.ts`）断它；
 * ② 组件这一层只断**我们自己画的那部分**：图例按钮、事件竖线、折叠说明、读屏读数、缩放状态。
 */
describe('cross-asset return chart', () => {
  it('registers exactly the modules it uses, no more', () => {
    // 多注册一个、少注册一个、换成 `import *` 都会红：按需注册才不会把整包 ECharts 拖进来。
    expect(CHART_MODULES).toHaveLength(6)
    expect(new Set(CHART_MODULES).size).toBe(6)
  })

  it('renders one plot and one legend button per listed line, and hides a line from the legend', async () => {
    const chart = await mount()
    try {
      expect(chart.host.querySelectorAll('[data-cross-asset-plot] svg')).toHaveLength(1)
      expect(legendIds(chart.host)).toEqual(['index', 'btc', 'eth'])
      // 五条线的口径：宏观两条有曲线才进图例。
      const macro = await mount({ macroCurves: { dxy: points, gold: points } })
      try {
        expect(legendIds(macro.host)).toEqual(['index', 'btc', 'eth', 'dxy', 'gold'])
      } finally { await macro.unmount() }
      // 点图例隐藏：按下态与「最后一条不许再隐藏」都在这里。
      await act(async () => chart.host.querySelector<HTMLElement>('[data-asset="btc"]')!.click())
      expect(chart.host.querySelector('[data-asset="btc"]')?.getAttribute('aria-pressed')).toBe('false')
      await act(async () => chart.host.querySelector<HTMLElement>('[data-asset="index"]')!.click())
      await act(async () => chart.host.querySelector<HTMLElement>('[data-asset="eth"]')!.click())
      expect(chart.host.querySelector('[data-asset="eth"]')?.hasAttribute('disabled')).toBe(true)
    } finally { await chart.unmount() }
  })

  it('marks a line without comparable data as text, not as a control', async () => {
    const silent = points.map(point => ({ ...point, returnPercent: null }))
    const chart = await mount({ curves: { index: points, btc: silent, eth: points } })
    try {
      // 本段无数据的那条线画不出来：它只说数据怎么了，没有颜色点、不可点（点它没有任何可见结果）。
      expect(chart.host.querySelector('[data-asset="btc"]')).not.toBeNull()
      expect(chart.host.querySelector('[data-asset="btc"]')?.tagName.toLowerCase()).toBe('span')
      expect(chart.host.querySelector('[data-no-comparable-data="btc"]')?.textContent).toContain(text.lineNoComparableData)
    } finally { await chart.unmount() }
  })

  it('draws the calendar events as focusable buttons that open the event', async () => {
    const onSelectEvent = vi.fn()
    const events = [
      { atMs: Date.parse(points[5]!.at), events: [], label: '发布', published: true, sources: 1, identityUnconfirmed: false },
      { atMs: Date.parse(points[9]!.at), events: [], label: '休市', published: false, sources: 1, identityUnconfirmed: false }
    ]
    const chart = await mount({ events, onSelectEvent })
    try {
      const lines = [...chart.host.querySelectorAll<HTMLElement>('[data-event-line]')]
      expect(lines).toHaveLength(2)
      // 已发布是实线、还没到是虚线：形状说明「这条发布过没有」。
      expect(lines[0]?.getAttribute('data-published')).toBe('true')
      expect(lines[1]?.getAttribute('data-published')).toBe('false')
      // 可聚焦、有名字（读屏听到时刻与事件名），点了打开事件。
      expect(lines[0]?.tagName.toLowerCase()).toBe('button')
      expect(lines[0]?.getAttribute('aria-label')).toContain('12:25:00')
      await act(async () => lines[1]!.click())
      expect(onSelectEvent).toHaveBeenCalledWith(events[1])
    } finally { await chart.unmount() }
  })

  it('tells the reader how many events the cap left out', async () => {
    const events = [{ atMs: Date.parse(points[3]!.at), events: [], label: '发布', published: true, sources: 1, identityUnconfirmed: false }]
    const chart = await mount({ events, eventsCollapsed: 4 })
    try {
      expect(chart.host.querySelector('.mi-cross-asset__event-line-note')?.textContent)
        .toBe(text.eventsCollapsed.replace('{count}', '4'))
    } finally { await chart.unmount() }
  })

  it('zooms with the keyboard and resets with 0 or a double click', async () => {
    const chart = await mount()
    try {
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      await chart.key('+')
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
      await chart.key('0')
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      await chart.key('+')
      await act(async () => chart.plot.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
      expect(chart.plot.getAttribute('data-zoom')).toBe('false')
      // Shift+方向键是平移：视窗挪动后仍然处于「放大」状态。
      await chart.key('+')
      await chart.key('ArrowRight', true)
      expect(chart.plot.getAttribute('data-zoom')).toBe('true')
    } finally { await chart.unmount() }
  })

  it('reads the inspected point to a screen reader, time and per-line value included', async () => {
    const chart = await mount()
    try {
      await chart.key('ArrowRight')
      const readout = chart.host.querySelector('[data-cross-asset-readable]')?.textContent ?? ''
      expect(readout).toContain('12:05:00')
      expect(readout).toContain('BTC')
      // 同一格每条线都给一个值（或「无数据」），不只是时间。
      // 头部一行时刻 + 每条线一行：3 条线 → 4 段。
      expect(readout.split('；')).toHaveLength(4)
    } finally { await chart.unmount() }
  })

  it('maps a hidden row to the line of the same name, and to nothing else', () => {
    // 行 id 与线 id 同名那条映射只有一处：多关一条、少关一条都会红。
    expect(chartLinesHiddenBy(['dxy'])).toEqual(['dxy'])
    expect(chartLinesHiddenBy(['us10y', 'realRate'])).toEqual([])
  })

  it('places an event line in the plot data area, not on the raw box width', async () => {
    // 2026-11-27 真机：图上一条曲线都看不见（绘图区被网格挤成 62px）。修好宽度之后还有一处错位——
    // ECharts 的绘图区左右各留内边距，事件竖线按整宽百分比摆会跟曲线错开（探针量到左端 46px）。
    // 这条用例断的是**那条竖线落在哪**：窗口第一格贴数据区左缘、最后一格贴右缘。
    const lineAt = (atMs: number, label: string): CrossAssetEventLine => ({
      atMs,
      events: [{ eventKey: label, title: label, countryCode: 'US', eventType: 'economic-indicator', lifecycleState: 'released', source: 'official' }],
      published: true, label, sources: 1, identityUnconfirmed: false
    })
    const events = [lineAt(Date.parse(points[0]!.at), '第一格'), lineAt(Date.parse(points[points.length - 1]!.at), '最后一格')]
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, {
        text, curves: { index: points, btc: points, eth: points }, events
      })))
      const lines = [...host.querySelectorAll<HTMLElement>('[data-event-line]')]
      expect(lines).toHaveLength(2)
      // 轨道缩掉绘图区两端的刻度内边距：竖线的 0% / 100% 因此正好落在数据区的左缘 / 右缘，
      // 与曲线同一套坐标。轨道不许接指针（它盖着整块绘图区）。
      const track = host.querySelector<HTMLElement>('.mi-cross-asset__event-track')
      expect(track).not.toBeNull()
      expect(track?.style.left).toBe(`${CROSS_ASSET_CHART_GRID.left}px`)
      expect(track?.style.right).toBe(`${CROSS_ASSET_CHART_GRID.right}px`)
      expect(lines[0]?.style.left).toBe('0%')
      expect(lines[1]?.style.left).toBe('100%')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('draws the axes with the grid the option exports, so the plot area has one definition', () => {
    // 事件竖线的 `calc` 与 ECharts 的 `grid` 用的是同一组内边距；两边各写一份就会错开。
    const option = crossAssetChartOption({
      labels: ['a', 'b'], instants: ['a', 'b'], zoom: { start: 0, end: 100 },
      series: [{ id: 'btc', name: 'BTC', color: '#fff', values: [0, 1] }],
      theme: { palette: { text: '', muted: '', grid: '', surface: '', lines: { index: '', btc: '', eth: '', dxy: '', gold: '' } }, fonts: { body: 12, meta: 11 } },
      copy: { noData: '无数据', forming: '实时未闭合' }
    })
    expect(option.grid).toMatchObject({ ...CROSS_ASSET_CHART_GRID, containLabel: false })
  })
})
