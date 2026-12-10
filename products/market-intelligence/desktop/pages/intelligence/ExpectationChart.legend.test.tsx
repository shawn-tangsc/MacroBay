// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { ExpectationChart, type ExpectationChartText, type ExpectationPoint } from './ExpectationChart'
import { expectationChartCopy } from './expectationChartCopy'
import { B, T0 } from './expectationChartGeometry'

/**
 * 期望图的「读图说明」三件事（界面设计 2026-12-10 复签）：
 * ① 图例/小字是 SVG 外面的一行 HTML，SVG 里只剩数据标签；
 * ② 说明句不占正文，收进平台 `helpTrigger` 那颗 ⓘ；
 * ③ 会议日标签在竖线顶端，日期轴留在底行。
 *
 * 单独一个文件：`ExpectationChart.twoSeries.test.tsx` 那条线也在改（读图硬指标），两边不抢同一份。
 */

const text: ExpectationChartText = {
  aria: '利率数学期望曲线',
  outcomes: { 'no-change': '维持', 'hike-25': '加息 25', 'hike-50-plus': '加息 50+', 'cut-25': '降息 25', 'cut-50-plus': '降息 50+' },
  expectation: '加权期望',
  vsYesterday: '较上一日',
  flat: '持平',
  noHistory: '无历史可比',
  legendCurrent: '本场会议',
  legendFollowing: '下一场会议',
  seriesNote: '实线＝本场会议，虚线＝下一场会议',
  seriesNoteNarrow: '虚线＝下一场会议',
  seriesGapNote: '中间没有读数的地方留空、不连线；空档可能是两场盘口接不上，也可能是那段没采到',
  seriesGapNoteNarrow: '没有读数的地方留空',
  justOpened: '盘口刚开',
  notComparable: '这一场盘口刚开市，还没有可比的历史'
}

const point = (at: string, bp: number): ExpectationPoint => ({
  at,
  bp,
  values: { 'no-change': 0.2, 'hike-25': 0.75, 'hike-50-plus': 0.03, 'cut-25': 0.01, 'cut-50-plus': 0.01 }
})

const current: readonly ExpectationPoint[] = [
  point('2026-11-20T00:00:00.000Z', 18), point('2026-11-20T12:00:00.000Z', 19),
  point('2026-11-21T00:00:00.000Z', 20), point('2026-11-21T12:00:00.000Z', 21),
  point('2026-11-22T00:00:00.000Z', 22), point('2026-11-22T12:00:00.000Z', 23)
]
/** 中间空两天：两场之间没有点就得断开，不许连成一段。 */
const following: readonly ExpectationPoint[] = [
  point('2026-11-21T00:00:00.000Z', 8), point('2026-11-21T12:00:00.000Z', 9),
  point('2026-11-24T00:00:00.000Z', 14), point('2026-11-24T12:00:00.000Z', 15)
]

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.replaceChildren()
})

async function chart(width = 700): Promise<void> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
      <ExpectationChart points={current} following={{ meetingDate: '2027-01-27', points: following }}
        meetingDates={['2026-11-21', '2027-01-27']} events={[]} height={240} width={width} text={text} />
    </ShellTimeZoneProvider></ShellLanguageProvider>)
  })
}

/** AntD 关掉的浮层还挂在 DOM 里（只是 hidden）：只看可见的那张。 */
function visiblePopoverText(): string {
  return [...document.querySelectorAll('.ant-popover')]
    .filter((element) => !element.classList.contains('ant-popover-hidden')
      && !/ant-zoom-.*-(leave|leave-active)/.test(element.className))
    .map((element) => element.querySelector('.platform-popover__content')?.textContent ?? '')
    .join(' ')
}

const topline = (): HTMLElement => document.body.querySelector<HTMLElement>('.mk-plot__topline')!
const helpButton = (): HTMLButtonElement => topline().querySelector<HTMLButtonElement>('.mk-plot__topline-action button')!

describe('期望图的图例与说明', () => {
  it('宽档图例是 SVG 上方的一行 HTML：两场的名字与快照里的日期', async () => {
    await chart()
    const row = topline()
    // 「这张图是什么」整层在 SVG 外面：SVG 里不再有图例文本节点。
    expect(document.body.querySelector('svg.mk-plot__svg')!.contains(row)).toBe(false)
    expect([...row.querySelectorAll('.mk-plot__legend-item')].map((item) => item.textContent))
      .toEqual(['本场会议 · 11-21', '下一场会议 · 01-27'])
    expect([...document.body.querySelectorAll('svg.mk-plot__svg text')]
      .map((node) => node.textContent ?? '').filter((text) => text.includes('本场会议'))).toEqual([])
  })

  it('说明句收进图例行的 ⓘ：宽档两句，图下不再留一行', async () => {
    await chart()
    expect(document.body.querySelector('.mk-plot__caption')).toBeNull()
    // 说明不进正文：那行只有名字与日期。
    expect(topline().textContent).not.toContain('留空')
    // 读屏名归平台那句，不是浮层正文。
    expect(helpButton().getAttribute('aria-label')).toBe('查看说明')
    act(() => { helpButton().dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await vi.waitFor(() => {
      expect(visiblePopoverText()).toContain('中间没有读数的地方留空、不连线')
    })
    expect(visiblePopoverText()).toContain('实线＝本场会议，虚线＝下一场会议')
  })

  it('会议日标签在竖线顶端，日期轴留在底行', async () => {
    await chart()
    const svgHeight = Number(document.body.querySelector('svg.mk-plot__svg')!.getAttribute('height'))
    const meetingLabels = [...document.body.querySelectorAll('.mk-plot__meeting-label')]
    expect(meetingLabels.length).toBeGreaterThan(0)
    for (const label of meetingLabels) {
      expect(Number(label.getAttribute('y'))).toBe(T0 - 4)
      expect(label.getAttribute('text-anchor')).toBe('middle')
      expect(Number(label.getAttribute('y'))).toBeLessThan(T0)
    }
    const axisLabels = [...document.body.querySelectorAll('.mk-plot__axis-date')]
    expect(axisLabels.length).toBeGreaterThan(0)
    for (const label of axisLabels) {
      // 两者的 y 分处 T0 两侧，同一屏内包围盒不可能相交。
      expect(Number(label.getAttribute('y'))).toBe(svgHeight - B + 16)
      expect(Number(label.getAttribute('y'))).toBeGreaterThan(T0)
    }
  })

  it('窄档说明只说留空，不说「不连线」（窄档只有一条线）', () => {
    // 界面设计 2026-12-10 复签的定稿：宽档两条线才说「不连线」，窄档只说留空。
    expect(expectationChartCopy['zh-CN'].seriesGapNoteNarrow).toBe('没有读数的地方留空')
    expect(expectationChartCopy['en-US'].seriesGapNoteNarrow).toBe('Where there is no reading the gap stays empty')
    expect(expectationChartCopy['zh-CN'].seriesGapNote).toContain('不连线')
  })

  it('窄档不出图例：小字只写虚线，ⓘ 只补留空那句', async () => {
    await chart(320)
    expect(document.body.querySelector('.mk-plot__legend-item')).toBeNull()
    expect(topline().querySelector('.mk-plot__series-note')?.textContent).toBe('虚线＝下一场会议')
    expect(document.body.querySelector('.mk-plot__caption')).toBeNull()
    expect(document.body.textContent).not.toContain('实线＝本场会议')
    act(() => { helpButton().dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await vi.waitFor(() => {
      expect(visiblePopoverText()).toContain('没有读数的地方留空')
      // 窄档只有一条线：说「不连线」会让读者去找第二条线（界面设计 2026-12-10 复签）。
      expect(visiblePopoverText()).not.toContain('不连线')
    })
    expect(visiblePopoverText()).not.toContain('实线＝本场会议')
  })
})
