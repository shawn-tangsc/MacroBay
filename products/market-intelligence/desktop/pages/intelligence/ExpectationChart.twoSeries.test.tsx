// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { ExpectationChart, type ExpectationChartText, type ExpectationPoint } from './ExpectationChart'
import { B, T0 } from './expectationChartGeometry'
import { ExpectationPanel } from './ExpectationPanel'
import type { PolicyPathCardText } from '@capabilities/macro-research/ui'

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

})

describe('读图的三处硬指标（用户 2026-12-10「怎么改成这个了」）', () => {
  /** 68 个十分钟点：正是真库里 12-09→12-10 那一段的形状。 */
  const dense = Array.from({ length: 68 }, (_unused, index) => point(
    new Date(Date.parse('2026-12-09T20:52:14.418Z') + index * 9.5 * 60_000).toISOString(),
    16.5 + Math.sin(index / 6) * 1.2))
  const axisLabels = (): string[] => Array.from(document.body.querySelectorAll('.mk-plot__svg text'))
    .filter((node) => (node.getAttribute('y') ?? '') === '116').map((node) => node.textContent ?? '')

  it('Y 轴刻度全是整档且含 0，绝不出现 +23 / +8 这种', async () => {
    await chart({ following: undefined })
    const ticks = Array.from(document.body.querySelectorAll('.mk-plot__svg text'))
      .filter((node) => node.getAttribute('text-anchor') === 'end')
      .map((node) => Number((node.textContent ?? '').replace(/bp$/, '').replace('−', '-')))
    expect(ticks).toContain(0)
    expect(ticks.filter((value) => value !== 0).every((value) => Math.abs(value) % 5 === 0)).toBe(true)
  })

  it('横轴至少两个日期标签，不是只落一个', async () => {
    // 真库那段就是同一个自然日里的 11 小时：按日期去重会只剩一个标签，必须补出第二个。
    await mount(<ExpectationChart points={dense} events={[]} height={240} width={700} text={text} />)
    // 刻度自带 `bp` 后缀，轴标签是 `MM-DD` 或 `HH:mm`——别把 `0bp` 也算成一个日期标签。
    const labels = Array.from(document.body.querySelectorAll('.mk-plot__svg text'))
      .map((node) => node.textContent ?? '')
      .filter((label) => /^(\d{2}-\d{2}|\d{1,2}:\d{2})$/.test(label))
    expect(new Set(labels).size).toBeGreaterThanOrEqual(2)
  })

  it('68 个点不画成一排等距圆点：折线为主，只给关键点打点', async () => {
    await mount(<ExpectationChart points={dense} events={[]} height={240} width={700} text={text} />)
    const dots = Array.from(document.body.querySelectorAll('circle.mk-plot__dot'))
      .map((node) => Number(node.getAttribute('cx')))
      .sort((left, right) => left - right)
    expect(document.body.querySelectorAll('path.mk-plot__line').length).toBeGreaterThan(0)
    expect(dots.length).toBeGreaterThanOrEqual(2)
    expect(dots.length).toBeLessThanOrEqual(12)
  })

  it('会议日是灰虚线并带 MM-DD 标签，与发布事件标记不是同一种画法', async () => {
    // 会议日要在轴内：这一段跨 12-08→12-10，12-09 的中点在中间。
    const acrossDays = Array.from({ length: 60 }, (_unused, index) => point(
      new Date(Date.parse('2026-12-08T06:00:00.000Z') + index * 60 * 60_000).toISOString(), 16.5))
    await mount(<ExpectationChart points={acrossDays} meetingDates={['2026-12-09']}
      events={[{ at: '2026-12-10T00:00:00.000Z', label: 'CPI', changeBp: 2, bp: 17 }]}
      height={240} width={700} text={text} />)
    const meeting = document.body.querySelector('.mk-plot__meeting-day')
    expect(meeting?.getAttribute('stroke')).toBe('var(--border)')
    expect(meeting?.getAttribute('stroke-dasharray')).toBe('2 4')
    // 会议日那条要带 MM-DD 标签；发布事件是另一种（白色半透明 3 3），两者不许共用一种画法。
    expect(document.body.textContent).toContain('12-09')
    const eventLine = Array.from(document.body.querySelectorAll('.mk-plot__svg line'))
      .find((node) => node.getAttribute('stroke') === 'rgba(255,255,255,0.28)')
    expect(eventLine?.getAttribute('stroke-dasharray')).toBe('3 3')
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

/**
 * **断点只认时间中断**（用户 2026-12-11「红条」）：十分钟一条的连续读数被 3px 的箱切成了
 * 「隔箱有值、隔箱空白」，画成一排竖条 + 一排断线。判据改成相邻读数的时间差超过 3 个节拍（30 分钟）。
 */
describe('断点由时间间隔决定，不是箱空', () => {
  const every10 = (count: number, startIso: string): readonly ExpectationPoint[] => Array.from(
    { length: count }, (_unused, index) => point(new Date(Date.parse(startIso) + index * 10 * 60_000).toISOString(), 16 + index * 0.1))

  it('十分钟一条、连续一小时：一条线、零断点', async () => {
    await mount(<ExpectationChart points={every10(7, '2026-12-10T10:00:00.000Z')} events={[]} height={240} width={700} text={text} />)
    expect(document.body.querySelectorAll('path.mk-plot__line').length).toBe(1)
  })

  it('中间真空两小时：恰好一个断点，两段线', async () => {
    const head = every10(4, '2026-12-10T10:00:00.000Z')
    const tail = every10(4, '2026-12-10T12:00:00.000Z')
    await mount(<ExpectationChart points={[...head, ...tail]} events={[]} height={240} width={700} text={text} />)
    expect(document.body.querySelectorAll('path.mk-plot__line').length).toBe(2)
  })

  it('两场之间仍断开：两条线各自成段，不跨场连线', async () => {
    await mount(<ExpectationChart points={every10(6, '2026-12-10T10:00:00.000Z')}
      following={{ meetingDate: '2027-01-27', points: every10(6, '2026-12-10T14:00:00.000Z') }}
      events={[]} height={240} width={700} text={text} />)
    expect(document.body.querySelectorAll('path.mk-plot__line').length).toBe(1)
    expect(document.body.querySelectorAll('path.mk-plot__line-following').length).toBe(1)
  })
})
