// @vitest-environment happy-dom
import { act, createElement } from 'react'
import * as echarts from 'echarts/core'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { CHART_MODULES, CrossAssetReturnChart, chartLinesHiddenBy } from '@capabilities/market-watch/ui'
import { eventLabelWidth, placeEventLabels, eventLabelBandHeight, EVENT_LABEL_FONT_PX, EVENT_LABEL_ROW_PX } from '@capabilities/market-watch/ui'
import { CROSS_ASSET_CHART_GRID, crossAssetChartOption } from '@capabilities/market-watch/ui'
import type { CrossAssetEventLine } from '@capabilities/market-watch/ui'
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
  eventLineSeparator: '、',
  eventFamily: {
    'us-employment-situation': '就业形势', 'us-cpi': 'CPI', 'us-pce': 'PCE',
    'us-gdp': 'GDP', 'us-durable-goods': '耐用品订单', 'us-fomc-decision': '美联储议息'
  },
  crossingLegend: '相对强弱换人', crossingLatest: '最近一次：{crossing}', crossingName: '{current} 超过 {previous} · {clock}',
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

const lineAt = (atMs: number, label: string, kind?: 'expiry'): CrossAssetEventLine => ({
  atMs,
  events: [{
    eventKey: label, title: label, countryCode: kind === 'expiry' ? 'GLB' : 'US',
    eventType: kind === 'expiry' ? 'financial-event' : 'economic-indicator', lifecycleState: 'released', source: 'official'
  }],
  published: true, label, memberTitles: [label], sources: 1, identityUnconfirmed: false,
  ...(kind === undefined ? {} : { kind })
})

/** happy-dom 的 WheelEvent 构造器不吃 deltaX / ctrlKey，只能补上去（产品代码读的就是这两个字段）。 */
const wheelEvent = (init: Readonly<{ deltaX?: number; deltaY?: number; ctrlKey?: boolean }>): WheelEvent => {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true })
  for (const [key, value] of Object.entries(init)) Object.defineProperty(event, key, { value })
  return event
}

const legendIds = (host: HTMLElement): (string | null)[] =>
  [...host.querySelectorAll('[data-asset]')].map(node => node.getAttribute('data-asset'))

/**
 * 这张图 2026-11-27 改成 ECharts（用户：「能用 echart 就用 echart」）。用例断两处：
 * ① **选项是纯函数**——几条线、断点、虚线尾、浮层文字、缩放口径都在 `crossAssetChartOption` 里，
 * 单独一套用例（`crossAssetReturnChartOptions.test.ts`）断它；
 * ② 组件这一层只断**我们自己画的那部分**：图例按钮、事件竖线、折叠说明、读屏读数、缩放状态。
 */
describe('相对强弱换人的图例与图下那句', () => {
  const at = points[10]!.at
  const crossing = {
    a: 'btc', b: 'gold', reason: 'leader-change', previousAhead: 'gold', currentAhead: 'btc',
    observedAt: at, dedupeKey: `btc-gold@${at}`
  } as const

  it('shows the legend item and the latest sentence when the window has a crossing', async () => {
    const { host, unmount } = await mount({ crossings: [crossing], macroCurves: { dxy: points, gold: points } })
    try {
      expect(host.textContent).toContain('相对强弱换人')
      expect(host.textContent).toContain('最近一次')
      expect(host.textContent).toContain('BTC 超过 黄金 XAU')
      // 时刻跟着那一行走（`{clock}` 在行文案里），图下这句也是分钟精度。
      expect(host.textContent).toMatch(/BTC 超过 黄金 XAU · .*\d{2}:\d{2}/u)
    } finally { await unmount() }
  })

  it('shows neither when there is no crossing, and leaves no placeholder', async () => {
    const { host, unmount } = await mount({})
    try {
      expect(host.textContent).not.toContain('相对强弱换人')
      expect(host.textContent).not.toContain('最近一次')
      expect(host.querySelector('[data-cross-asset-crossing]')).toBeNull()
    } finally { await unmount() }
  })

  it('drops the diamond for a pair with a hidden leg — it would read as the other line', async () => {
    const { host, unmount } = await mount({ crossings: [crossing], macroCurves: { dxy: points, gold: points } })
    try {
      expect(host.querySelector('[data-cross-asset-crossing]')).not.toBeNull()
      // 图例里关掉黄金：BTC↔黄金 那一对里有一条腿不画了，菱形只挂在 BTC 上就会被读成「BTC 自己出了事」。
      await act(async () => host.querySelector<HTMLElement>('[data-asset="gold"]')!.click())
      expect(host.querySelector('[data-cross-asset-crossing]')).toBeNull()
      // 恢复：同一枚菱形回到图上。
      await act(async () => host.querySelector<HTMLElement>('[data-asset="gold"]')!.click())
      expect(host.querySelector('[data-cross-asset-crossing]')).not.toBeNull()
    } finally { await unmount() }
  })
})

describe('cross-asset return chart', () => {
  it('registers exactly the modules it uses, no more', () => {
    // 多注册一个、少注册一个、换成 `import *` 都会红：按需注册才不会把整包 ECharts 拖进来。
    // 六件：折线、网格、浮层、竖线、**菱形标记**（相对强弱换人）、SVG 渲染器；不注册缩放。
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
      { atMs: Date.parse(points[5]!.at), events: [], label: '发布', memberTitles: ['发布'], published: true, sources: 1, identityUnconfirmed: false },
      { atMs: Date.parse(points[9]!.at), events: [], label: '休市', memberTitles: ['休市'], published: false, sources: 1, identityUnconfirmed: false }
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
    const events = [{ atMs: Date.parse(points[3]!.at), events: [], label: '发布', memberTitles: ['发布'], published: true, sources: 1, identityUnconfirmed: false }]
    const chart = await mount({ events, eventsCollapsed: 4 })
    try {
      expect(chart.host.querySelector('.mi-cross-asset__event-line-note')?.textContent)
        .toBe(text.eventsCollapsed.replace('{count}', '4'))
    } finally { await chart.unmount() }
  })

  it('offers no zoom controls or gestures: the viewport stays on the full window', async () => {
    const chart = await mount({ events: [lineAt(Date.parse(points[20]!.at), '靠后那条')] })
    try {
      const markerLeft = (): number => Number.parseFloat(chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!.style.left)
      const before = markerLeft()
      expect(chart.plot.hasAttribute('data-zoom')).toBe(false)
      await chart.key('+')
      await chart.key('-')
      await chart.key('0')
      await act(async () => chart.plot.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
      await chart.key('ArrowRight', true)
      expect(markerLeft()).toBeCloseTo(before, 5)
      const instance = echarts.getInstanceByDom(chart.host.querySelector('.mi-cross-asset__plot-canvas')!)!
      expect((instance.getOption() as { dataZoom?: unknown }).dataZoom).toBeUndefined()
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
    const events = [lineAt(Date.parse(points[0]!.at), '第一格'), lineAt(Date.parse(points[points.length - 1]!.at), '最后一格')]
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, {
        text, curves: { index: points, btc: points, eth: points }, events
      })))
      // 竖线（标记）在 0% / 100%：轨道缩掉绘图区两端的刻度内边距，于是正好落在数据区的左缘 / 右缘，
      // 与曲线同一套坐标。轨道不许接指针（它盖着整块绘图区）。
      const track = host.querySelector<HTMLElement>('.mi-cross-asset__event-track')
      expect(track).not.toBeNull()
      expect(track?.style.left).toBe(`${CROSS_ASSET_CHART_GRID.left}px`)
      expect(track?.style.right).toBe(`${CROSS_ASSET_CHART_GRID.right}px`)
      const markers = [...host.querySelectorAll<HTMLElement>('.mi-cross-asset__event-line')]
      expect(markers.map(marker => marker.style.left)).toEqual(['0%', '100%'])
      // 名字在带子里、横向居中在自己那条线上（首尾两块往里让，所以是像素而不是 0% / 100%）。
      const chips = [...host.querySelectorAll<HTMLElement>('[data-event-line]')]
      expect(chips).toHaveLength(2)
      expect(chips.every(chip => chip.style.left.endsWith('px'))).toBe(true)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('draws the axes with the grid the option exports, so the plot area has one definition', () => {
    // 事件竖线的 `calc` 与 ECharts 的 `grid` 用的是同一组内边距；两边各写一份就会错开。
    const option = crossAssetChartOption({
      labels: ['a', 'b'], instants: ['a', 'b'],
      series: [{ id: 'btc', name: 'BTC', color: '#fff', values: [0, 1] }],
      theme: { palette: { text: '', muted: '', grid: '', surface: '', lines: { index: '', btc: '', eth: '', dxy: '', gold: '' } }, fonts: { body: 12, meta: 11 } },
      copy: { noData: '无数据', forming: '实时未闭合' }
    })
    expect(option.grid).toMatchObject({ ...CROSS_ASSET_CHART_GRID, containLabel: false })
  })

  it('moves the event line when the live window advances one bar, with the curves', async () => {
    // 2026-11-27 用户真机（补的线索）：「socket 小范围动的时候」——实时流一前进，窗口挪一格，曲线跟着走了，
    // 事件竖线却钉在原地。竖线的百分比必须按**新窗口**重算：同一件事在窗口里往后挪一格，它的 left% 就该变小。
    const shifted = Array.from({ length: 25 }, (_, index) => ({
      at: new Date(Date.parse(points[0]!.at) + (index + 1) * 5 * 60_000).toISOString(),
      returnPercent: points[index % points.length]!.returnPercent
    }))
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const event = lineAt(Date.parse(points[12]!.at), '中间那条')
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, {
        text, curves: { index: points, btc: points, eth: points }, events: [event]
      })))
      // 位置读**标记**（曲线区里的百分比）；名字在带子里、坐标是像素，另一处断言。
      const readLeft = (): number => Number.parseFloat(host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!.style.left)
      // 25 个采样、事件在第 12 格：整段视窗里正好一半。
      expect(readLeft()).toBeCloseTo(50, 5)
      // 窗口前进一格（丢掉第 0 格、末尾补一格）：同一件事变成第 11 格 / 24 段。
      await act(async () => root.render(createElement(ScopedCrossAssetReturnChart, {
        text, curves: { index: shifted, btc: shifted, eth: shifted }, events: [event]
      })))
      expect(readLeft()).toBeCloseTo(11 / 24 * 100, 5)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('leaves event lines anchored to the full window when a stale dataZoom action is dispatched', async () => {
    const chart = await mount({ events: [lineAt(Date.parse(points[20]!.at), '靠后那条')] })
    try {
      const marker = chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!
      expect(Number.parseFloat(marker.style.left)).toBeCloseTo(20 / 24 * 100, 4)
      const instance = echarts.getInstanceByDom(chart.host.querySelector('.mi-cross-asset__plot-canvas')!)!
      instance.dispatchAction({ type: 'dataZoom', start: 70, end: 90 })
      expect(Number.parseFloat(marker.style.left)).toBeCloseTo(20 / 24 * 100, 4)
    } finally { await chart.unmount() }
  })

  it('estimates the name width the way the pills are drawn, so the band can place them', () => {
    // 宽度是估算（不量 DOM）：中文按整字宽、ASCII 按 0.62 折算，再加药丸的内边距与边框。
    const chinese = '期权到期'
    expect(eventLabelWidth(chinese)).toBe(chinese.length * EVENT_LABEL_FONT_PX + 14)
    expect(eventLabelWidth('CPI')).toBeLessThan(eventLabelWidth(chinese))
    // 同一句话越长越宽——夹边与叠行都靠这个数。
    expect(eventLabelWidth('美联储议息会议决议与新闻发布会全文')).toBeGreaterThan(eventLabelWidth(chinese))
  })

  it('lets pointerdown and wheel events bubble, so the chart never steals surrounding gestures', async () => {
    const outer = vi.fn()
    const host = document.createElement('div')
    const container = document.createElement('div')
    document.body.append(container)
    container.append(host)
    const root = createRoot(container)
    try {
      await act(async () => root.render(createElement('div', { onPointerDown: outer },
        createElement(ScopedCrossAssetReturnChart, { text, curves: { index: points, btc: points, eth: points } }))))
      const plot = container.querySelector<HTMLElement>('[data-cross-asset-plot]')!
      const plotDown = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
      await act(async () => { plot.dispatchEvent(plotDown) })
      expect(outer).toHaveBeenCalledTimes(1)
      const wheel = wheelEvent({ deltaX: 80, deltaY: 0 })
      await act(async () => { plot.dispatchEvent(wheel) })
      expect(wheel.defaultPrevented).toBe(false)
    } finally { await act(async () => root.unmount()); container.remove() }
  })

  it('keeps one chart instance across inspection, so keyboard readout never rebuilds the plot', async () => {
    const chart = await mount({ events: [lineAt(Date.parse(points[18]!.at), '靠后那条')] })
    try {
      const before = chart.host.querySelector('[data-cross-asset-plot] svg')
      expect(before).not.toBeNull()
      await chart.key('ArrowRight')
      expect(chart.host.querySelector('[data-cross-asset-plot] svg')).toBe(before)
      await chart.key('End')
      expect(chart.host.querySelector('[data-cross-asset-plot] svg')).toBe(before)
    } finally { await chart.unmount() }
  })

  it('leaves vertical, horizontal and pinch wheel gestures to the page with no zoom', async () => {
    const chart = await mount({ events: [lineAt(Date.parse(points[18]!.at), '靠后那条')] })
    try {
      Object.defineProperty(chart.plot, 'clientWidth', { configurable: true, value: 800 })
      const marker = chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!
      const before = Number.parseFloat(marker.style.left)
      const canvas = chart.host.querySelector<HTMLElement>('.mi-cross-asset__plot-canvas')!
      for (const event of [
        wheelEvent({ deltaX: 0, deltaY: -40 }),
        wheelEvent({ deltaX: 80, deltaY: 0 }),
        wheelEvent({ deltaX: 0, deltaY: -40, ctrlKey: true })
      ]) {
        await act(async () => { canvas.dispatchEvent(event) })
        expect(event.defaultPrevented).toBe(false)
      }
      expect(Number.parseFloat(marker.style.left)).toBeCloseTo(before, 5)
    } finally { await chart.unmount() }
  })
})
