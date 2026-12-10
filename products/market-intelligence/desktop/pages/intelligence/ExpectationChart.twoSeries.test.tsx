// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { ExpectationChart, type ExpectationChartText, type ExpectationPoint } from './ExpectationChart'
import { B, L, T0 } from './expectationChartGeometry'
import { ExpectationPanel } from './ExpectationPanel'
import type { PolicyPathCardText } from './PolicyPathCard'

/**
 * **两场会议两条线**（界面设计 2026-12-10 签字的四条）：同一时间轴、同一 Y 轴；本场实线+实心点、
 * 下一场同色虚线+空心点，**不许加第二种色相**；空档不插值；<3 点不出线；读不到走错误态。
 *
 * 用户原话是「其实同时会有这一期的盘口和下一期的盘口」——采集已经并行跟两场（09179c8d2），
 * 这里判的是图上把两场分得开、且不伪造连续性。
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
  justOpened: '盘口刚开',
  notComparable: '这一场盘口刚开市，还没有可比的历史'
}

const policyText = { shortOutcomes: text.outcomes } as unknown as PolicyPathCardText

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
/** 中间空了两天：两场之间没有点就得断开，不许连成一段（那是插值）。 */
const followingWithGap: readonly ExpectationPoint[] = [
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
  document.body.innerHTML = ''
})

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
      {element}
    </ShellTimeZoneProvider></ShellLanguageProvider>)
  })
  return host
}

const chart = (input: Readonly<{ following?: readonly ExpectationPoint[]; width?: number }>) => mount(
  <ExpectationChart points={current} {...(input.following ? { following: { meetingDate: '2027-01-27', points: input.following } } : {})}
    meetingDates={['2026-11-21', '2027-01-27']} events={[]} height={240} width={input.width ?? 700} text={text} />
)


const readingWith = (points: readonly ExpectationPoint[]) => ({
  meetingDate: '2026-12-09',
  daysUntilMeeting: 9,
  hasProjectionMaterials: true,
  phase: { kind: 'normal' as const },
  probability: {
    venue: 'polymarket',
    asOf: '2026-11-24T06:00:00.000Z',
    outcome: 'hike-25' as const,
    value: 0.75,
    series: points.map((item) => ({ at: item.at, values: item.values }))
  },
  staleness: 'live' as const
})

describe('两场会议两条线', () => {
  it('本场实线实心点、下一场虚线空心点，两条线同一个颜色', async () => {
    await chart({ following: followingWithGap })
    const solid = Array.from(document.body.querySelectorAll('path.mk-plot__line'))
    const dashed = Array.from(document.body.querySelectorAll('path.mk-plot__line-following'))
    expect(solid.length).toBeGreaterThan(0)
    expect(dashed.length).toBeGreaterThan(0)
    // 虚线必须真是虚线，且与本场同色——线型与点样式已是两条通道，不加第二种色相。
    expect(dashed.every((path) => path.getAttribute('stroke-dasharray') === '4 4')).toBe(true)
    const strokes = new Set([...solid, ...dashed].map((path) => path.getAttribute('stroke')))
    expect(strokes.size).toBe(1)

    const filled = document.body.querySelectorAll('circle.mk-plot__dot')
    const hollow = Array.from(document.body.querySelectorAll('circle.mk-plot__dot-following'))
    expect(filled.length).toBeGreaterThan(0)
    expect(hollow.length).toBeGreaterThan(0)
    expect(hollow.every((dot) => dot.getAttribute('fill') === 'none')).toBe(true)
  })

  it('两场之间没有点的空档断开，不插值连成一段', async () => {
    await chart({ following: followingWithGap })
    const dashed = document.body.querySelectorAll('path.mk-plot__line-following')
    // 空了两天 ⇒ 至少两段；一段跨过空档就是插值。
    expect(dashed.length).toBeGreaterThanOrEqual(2)
  })

  it('点数少于三个只留「盘口刚开」，不画线', async () => {
    await chart({ following: [point('2026-11-24T00:00:00.000Z', 14), point('2026-11-24T12:00:00.000Z', 15)] })
    expect(document.body.querySelectorAll('path.mk-plot__line-following').length).toBe(0)
    expect(document.body.textContent).toContain('盘口刚开')
  })

  it('宽档图例是 SVG 上方的一行 HTML：两场的名字与快照里的日期', async () => {
    await chart({ following: followingWithGap })
    const topline = document.body.querySelector('.mk-plot__topline')
    expect(topline).not.toBeNull()
    // 「这张图是什么」整层移出 SVG：SVG 里只剩数据标签，不再有图例文本节点。
    expect(document.body.querySelector('svg.mk-plot__svg')!.contains(topline)).toBe(false)
    // 名字来自文案键、日期来自这次快照的两场会议（不许写死）。
    expect([...topline!.querySelectorAll('.mk-plot__legend-item')].map((item) => item.textContent))
      .toEqual(['本场会议 · 11-21', '下一场会议 · 01-27'])
    expect([...document.body.querySelectorAll('svg.mk-plot__svg text')]
      .map((node) => node.textContent ?? '').filter((text) => text.includes('本场会议'))).toEqual([])
  })

  it('宽档图注是 SVG 下方一行 HTML，仍是两句版', async () => {
    await chart({ following: followingWithGap })
    const caption = document.body.querySelector('.mk-plot__caption')
    expect(caption).not.toBeNull()
    expect(caption!.textContent).toBe('实线＝本场会议，虚线＝下一场会议')
    expect(document.body.querySelector('svg.mk-plot__svg')!.contains(caption)).toBe(false)
  })

  it('会议日标签挪到竖线顶端，与底行日期轴不再同一 baseline', async () => {
    await chart({ following: followingWithGap })
    const svgHeight = Number(document.body.querySelector('svg.mk-plot__svg')!.getAttribute('height'))
    const meetingLabels = [...document.body.querySelectorAll('.mk-plot__meeting-label')]
    expect(meetingLabels.length).toBeGreaterThan(0)
    for (const label of meetingLabels) {
      // 竖线顶端在 T0；标签压在它上面，底行只剩日期轴。
      expect(Number(label.getAttribute('y'))).toBe(T0 - 4)
      expect(label.getAttribute('text-anchor')).toBe('middle')
      expect(Number(label.getAttribute('y'))).toBeLessThan(T0)
    }
    const axisLabels = [...document.body.querySelectorAll('.mk-plot__axis-date')]
    expect(axisLabels.length).toBeGreaterThan(0)
    for (const label of axisLabels) {
      // 日期轴留在底行：两者的 y 分处 T0 两侧，包围盒不可能相交。
      expect(Number(label.getAttribute('y'))).toBe(svgHeight - B + 16)
      expect(Number(label.getAttribute('y'))).toBeGreaterThan(T0)
    }
  })

  it('窄档只画下一场那条：SVG 上方那行只剩虚线半句，也不出图注', async () => {
    await chart({ following: followingWithGap, width: 320 })
    expect(document.body.querySelectorAll('path.mk-plot__line').length).toBe(0)
    expect(document.body.querySelectorAll('path.mk-plot__line-following').length).toBeGreaterThan(0)
    // 窄档不画本场线，那句「实线＝本场会议」就是错的：只留虚线那半句；图注也不重复一遍。
    expect(document.body.querySelector('.mk-plot__legend-item')).toBeNull()
    expect(document.body.querySelector('.mk-plot__topline .mk-plot__series-note')?.textContent)
      .toBe('虚线＝下一场会议')
    expect(document.body.querySelector('.mk-plot__caption')).toBeNull()
    expect(document.body.textContent).not.toContain('实线＝本场会议')
  })
})

describe('「无历史可比」不许顶替读不到', () => {
  it('源读不到时是错误态，不出现「无历史可比」', async () => {
    await mount(<ExpectationPanel locale="zh-CN" policyText={policyText} pending={false} onRetry={() => undefined} />)
    // 判据两半：① 没有那张图的读数时，界面是错误态（有具名原因、有重试）；② 不拿「无历史可比」顶替。
    expect(document.body.querySelector('[data-state-icon="error"]')).not.toBeNull()
    expect(document.body.textContent).not.toContain('无历史可比')
  })

  it('点数不足三个才说「刚开市」，有历史只是不够一天就什么都不说', async () => {
    // 只有 2 点：说「这一场盘口刚开市，还没有可比的历史」。
    await mount(<ExpectationPanel locale="zh-CN" policyText={policyText} pending={false} onRetry={() => undefined}
      policyReading={readingWith([point('2026-11-24T00:00:00.000Z', 14), point('2026-11-24T06:00:00.000Z', 15)])} />)
    expect(document.body.textContent).toContain('这一场盘口刚开市，还没有可比的历史')
    expect(document.body.textContent).not.toContain('无历史可比')
  })
})
