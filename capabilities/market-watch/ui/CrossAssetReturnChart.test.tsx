// @vitest-environment happy-dom
import { act, createElement } from 'react'
import * as echarts from 'echarts/core'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { CHART_MODULES, CrossAssetReturnChart, chartLinesHiddenBy, panWindowByWheel } from '@capabilities/market-watch/ui'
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
    // 七件：折线、网格、浮层、竖线、**菱形标记**（相对强弱换人）、缩放、SVG 渲染器。
    expect(CHART_MODULES).toHaveLength(7)
    expect(new Set(CHART_MODULES).size).toBe(7)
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
      labels: ['a', 'b'], instants: ['a', 'b'], zoom: { start: 0, end: 100 },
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

  it('moves the line on the frame the chart draws, without waiting for a React render', async () => {
    // 用户 2026-11-27：「socket 小范围动的时候，曲线跟着走了、事件竖线没跟着走」。竖线原先是 React 按
    // `datazoom` 回调的状态摆的——那要等一次 setState + 一次渲染，落在库的渲染循环之外，库为了跟手会把
    // 自己那一帧追过去，于是两边差一帧。现在库每画完一帧就按**它当下的视窗**把线摆一次。
    // 这条用例故意不套 `act`：React 的 state 还没刷，DOM 却必须已经是新窗口的位置——只有「每帧同步」做得到。
    const chart = await mount({ events: [lineAt(Date.parse(points[20]!.at), '靠后那条')] })
    try {
      const marker = chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!
      expect(Number.parseFloat(marker.style.left)).toBeCloseTo(20 / 24 * 100, 4)
      const instance = echarts.getInstanceByDom(chart.host.querySelector('.mi-cross-asset__plot-canvas')!)!
      instance.dispatchAction({ type: 'dataZoom', start: 70, end: 90 })
      // 同一件事落在 70–90 的新视窗里：(83.33 − 70) / 20 = 66.67%。
      expect(Number.parseFloat(marker.style.left)).toBeCloseTo((20 / 24 * 100 - 70) / 20 * 100, 4)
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

  it('takes a drag that starts on the plot, so the surrounding drawer swipe cannot grab the same gesture', async () => {
    // 2026-11-27 真机（窄档）：「这个拖动的事件和旁边抽屉拖动的事件重复了」——页面那层把整页的
    // pointerdown 当成「拖抽屉」的起点，横向拖过阈值就把 AI 结论抽屉拉开，同一次拖动于是被两个东西接走。
    // 图必须自己把手势收住：按在图上的 pointerdown 不再冒泡到外面那层。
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
      expect(outer).not.toHaveBeenCalled()
      // 同样的按下落在图外面，外面那层照旧收得到：证明收住的是「图上的这一下」，不是把整页都堵死。
      const outside = container.querySelector<HTMLElement>('.mi-cross-asset__legend')!
      await act(async () => { outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true })) })
      expect(outer).toHaveBeenCalledTimes(1)
    } finally { await act(async () => root.unmount()); container.remove() }
  })

  it('keeps one chart instance across zoom and inspection, so a gesture is never rebuilt mid-way', async () => {
    // 2026-11-27 真机：「放大后左右滑动不能移动窗口」。根因不在手势，而在**每渲染一次就重建图表**：
    // 轴刻度的格式化函数每次渲染换个身份 → `labels` 的 memo 每次失效 → 画图那个 effect 每次重跑，
    // `dispose` + `init` 一遍。拖动属于 ECharts 的实例状态，第一帧重建就等于把手指底下的拖动掐断。
    const chart = await mount({ events: [lineAt(Date.parse(points[18]!.at), '靠后那条')] })
    try {
      const before = chart.host.querySelector('[data-cross-asset-plot] svg')
      expect(before).not.toBeNull()
      // 缩放、键盘读数都是纯状态变化：图上那一个 svg 节点必须还是同一个。
      await chart.key('+')
      expect(chart.host.querySelector('[data-cross-asset-plot] svg')).toBe(before)
      await chart.key('ArrowRight')
      expect(chart.host.querySelector('[data-cross-asset-plot] svg')).toBe(before)
      await chart.key('0')
      expect(chart.host.querySelector('[data-cross-asset-plot] svg')).toBe(before)
    } finally { await chart.unmount() }
  })

  it('pans the window on a two-finger horizontal swipe, with the direction a scroll container has', () => {
    // 位移按「占绘图区宽度的比例 × 当前视窗宽度」折算：800px 宽、视窗 20–60 时横滑 80px = 4 个百分点。
    expect(panWindowByWheel({ start: 20, end: 60 }, 80, 800)).toEqual({ start: 24, end: 64 })
    // 走反方向同理，并且两端夹住：视窗不许跑到 0 之前或 100 之后。
    expect(panWindowByWheel({ start: 20, end: 60 }, -80, 800)).toEqual({ start: 16, end: 56 })
    expect(panWindowByWheel({ start: 0, end: 40 }, -80, 800)).toEqual({ start: 0, end: 40 })
    expect(panWindowByWheel({ start: 60, end: 100 }, 80, 800)).toEqual({ start: 60, end: 100 })
    // 整段都看得见时没有可移的：那时读者的手势该是捏合放大，不是平移。
    expect(panWindowByWheel({ start: 0, end: 100 }, 80, 800)).toEqual({ start: 0, end: 100 })
    // 量不到宽度（离屏）时不做除零的傻事。
    expect(panWindowByWheel({ start: 20, end: 60 }, 80, 0)).toEqual({ start: 20, end: 60 })
  })

  it('takes the horizontal swipe for the chart and leaves the vertical one to the page', async () => {
    // 2026-11-27 用户报「不能左右滑动来移动窗口」：两指横滑以前没有出口（ECharts 的 moveOnMouseWheel
    // 一开就会连竖向滚轮一起吃掉，页面就滚不动了）。这条断的是**轴之分**：横向被这张图吃掉、竖向与捏合放行。
    // 挑靠后那一格：缩放是以视窗中心为锚的，正中那一点**不动**（它的百分比恒为 50），量不出平移。
    const chart = await mount({ events: [lineAt(Date.parse(points[18]!.at), '靠后那条')] })
    try {
      // 量不到宽度的环境里平移会被跳过，这里给它一个真实宽度。
      Object.defineProperty(chart.plot, 'clientWidth', { configurable: true, value: 800 })
      expect(chart.plot.clientWidth).toBe(800)
      const vertical = wheelEvent({ deltaX: 0, deltaY: -40 })
      chart.plot.dispatchEvent(vertical)
      expect(vertical.defaultPrevented, '竖向是滚页面').toBe(false)
      const pinch = wheelEvent({ deltaX: 0, deltaY: -40, ctrlKey: true })
      chart.plot.dispatchEvent(pinch)
      expect(pinch.defaultPrevented, '捏合归 ECharts').toBe(false)
      // 整段时横滑没有可移的，但仍然归这张图，不让宿主把它当侧滑返回。
      const fullRange = wheelEvent({ deltaX: 80, deltaY: 0 })
      chart.plot.dispatchEvent(fullRange)
      expect(fullRange.defaultPrevented).toBe(true)
      // 放大一段之后横滑真的挪窗：事件竖线（按视窗百分比摆）跟着往右走。
      await chart.key('+')
      const before = Number.parseFloat(chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!.style.left)
      // 放大之后它确实离开了正中（否则下面的比较什么也证明不了）。
      expect(before).toBeGreaterThan(60)
      const swipe = wheelEvent({ deltaX: 80, deltaY: 0 })
      // 派发事件要把 React 的更新冲掉（`act` 之外派发，DOM 还停在上一帧）。
      await act(async () => { chart.plot.dispatchEvent(swipe) })
      expect(swipe.defaultPrevented).toBe(true)
      const after = Number.parseFloat(chart.host.querySelector<HTMLElement>('.mi-cross-asset__event-line')!.style.left)
      expect(after).toBeLessThan(before)
    } finally { await chart.unmount() }
  })
})
