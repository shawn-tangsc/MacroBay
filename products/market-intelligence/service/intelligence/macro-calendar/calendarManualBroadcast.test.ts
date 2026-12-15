import { describe, expect, it } from 'vitest'

import { renderCalendarBroadcastSentence } from './calendarEventReminderCopy'
import { buildCalendarManualBroadcast } from './calendarManualBroadcast'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'

/**
 * 手动触发丑牛播报（用户 2026-12-04）：与自动播报**同源同一套**。
 * 判据共用 `isCalendarBroadcastable`、措辞共用同一批函数；窗口＝24 小时（自动播报的最大提前量）。
 */
const NOW = '2026-12-04T12:00:00.000Z'
const TZ = 'Asia/Shanghai'

const event = (over: Partial<CalendarBroadcastEvent> = {}): CalendarBroadcastEvent => ({
  eventKey: 'event-nfp', title: '非农就业人数', countryName: '美国',
  scheduledAt: '2026-12-05T06:00:00.000Z', importance: 'high', tier: 1, instantKind: 'start', ...over
})

const build = (events: readonly CalendarBroadcastEvent[], now = NOW) =>
  buildCalendarManualBroadcast({ events, now, timeZone: TZ })

describe('手动触发：只列「接下来 24 小时内本来会播的」', () => {
  it('低重要性、未分级的也列（每行都播，只是只播一次）', () => {
    const result = build([
      event(),
      // 同一时刻的另外两个对象：合成同一条。
      event({ eventKey: 'mid', title: '零售销售', tier: 2, importance: 'medium' }),
      event({ eventKey: 'low', title: '原油库存', tier: undefined, importance: 'low' })
    ])
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    // 用户 2026-12-06：拿 `isCalendarBroadcastable`（四档判据）当筛子会把低重要性/未分级整批丢掉，
    // 读者看到的就是「未来没有需要关注的」。那个判据只回答「走四档还是一小时档」，不回答「播不播」。
    expect(result.items.map((item) => item.title))
      .toEqual(['非农就业人数 · 美国', '零售销售 · 美国', '原油库存 · 美国'])
  })

  it('窗口是 24 小时：24 小时内列、超过就不列（不引第二个窗口）', () => {
    // 剩 23 小时 30 分：在窗口内。
    expect(build([event({ scheduledAt: '2026-12-05T11:30:00.000Z' })]).state).toBe('send')
    // 剩 24 小时 30 分：窗口外。
    expect(build([event({ scheduledAt: '2026-12-05T12:30:00.000Z' })]).state).toBe('none')
  })

  it('按时刻升序；超过 8 条时截断行把被砍的名字列出来', () => {
    const many = Array.from({ length: 10 }, (_, index) => event({
      eventKey: `e${index}`, title: `发布${index}`,
      scheduledAt: new Date(Date.parse(NOW) + (index + 1) * 60 * 60_000).toISOString()
    }))
    const result = build(many)
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items).toHaveLength(8)
    expect(result.overflow).toBe(2)
    // 用户 2026-12-04：「另有 7 场」只说数量，读者不知道被砍的是什么。现在列名字。
    expect(result.rendered['zh-CN']!.body).toContain('另有 2 条：发布8、发布9（共 2 条）')
    // 数量对得上：显示条数 + 另有条数 = 总数。
    expect(result.items.length + result.overflow).toBe(many.length)
    // 升序：正文第一行是「接下来…」那句头部，第一个对象紧随其后。
    const lines = result.rendered['zh-CN']!.body.split('\n')
    expect(lines[0]).toContain('接下来')
    expect(lines[1]).toContain('发布 · 还有')
    expect(lines[2]).toContain('发布0')
  })

  it('未分级（tier 与 importance 都没有）也列：日历页上有的行都播', () => {
    const result = build([event({ eventKey: 'unrated', title: '未分级事件', tier: undefined, importance: undefined })])
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items.map((item) => item.title)).toEqual(['未分级事件 · 美国'])
  })

  it('24 小时内为空 → 不发空推送，给界面一句人话', () => {
    expect(build([])).toEqual({ state: 'none', reason: 'nothing-in-window' })
  })
})

/**
 * 日期类（期权到期 / 休市 / 结构日）与发布类**同一个窗口、同一张列表**（用户 2026-12-06）。
 *
 * 用户看到的症状：20:00 那条播报写着「明天（12-07）：期权到期」，20:2x 点手动按钮却回
 * 「未来没有需要关注的」。根因是日期类不在发布表里，手动路径根本没读它。
 */
describe('日期类进同一张列表', () => {
  const dayTypes = [{ day: '2026-12-07', label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } }] as const

  it('日期类列出「12/07 · 期权到期」：带日期、不写「还有多久」', () => {
    const result = buildCalendarManualBroadcast({
      events: [event()], now: NOW, timeZone: TZ, dayTypes: [...dayTypes]
    })
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items.map((item) => item.title)).toContain('期权到期')
    const body = result.rendered['zh-CN']!.body
    expect(body).toContain('12/07 · 期权到期')
    // 整天事实：不写「还有 N 小时」，也不把 0 点当成发布时刻。
    expect(body).not.toContain('12/07 08:00 发布')
    expect(body.split('\n').find((line) => line.includes('期权到期'))).toBe('12/07 · 期权到期')
  })

  it('只有日期类也要发（不写成「未来没有」）', () => {
    const result = buildCalendarManualBroadcast({ events: [], now: NOW, timeZone: TZ, dayTypes: [...dayTypes] })
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items).toHaveLength(1)
    expect(result.rendered['zh-CN']!.body).toContain('12/07 · 期权到期')
  })

  it('8 条上限与发布类共用，日期类先占位：10 场发布 + 1 条日期类 → 日期类在列表里', () => {
    const many = Array.from({ length: 10 }, (_, index) => event({
      eventKey: `e${index}`, title: `发布${index}`,
      scheduledAt: new Date(Date.parse(NOW) + (index + 1) * 60 * 60_000).toISOString()
    }))
    const result = buildCalendarManualBroadcast({ events: many, now: NOW, timeZone: TZ, dayTypes: [...dayTypes] })
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    // 8 条里含日期类：发布类只排得下 7 场。
    expect(result.items).toHaveLength(8)
    expect(result.items.at(-1)!.title).toBe('期权到期')
    expect(result.overflow).toBe(3)
    expect(result.rendered['zh-CN']!.body).toContain('12/07 · 期权到期')
  })
})

describe('手动与自动：同一场发布、同一时刻，措辞逐字一致', () => {
  it('对象行与自动播报那一行逐字相同（同一批碎片、同一个拼行函数）', () => {
    const manual = build([event()])
    expect(manual.state).toBe('send')
    if (manual.state !== 'send') return
    const automatic = renderCalendarBroadcastSentence({
      candidate: {
        scheduledAt: '2026-12-05T06:00:00.000Z', offsetMinutes: 1440,
        remainingMinutes: manual.items[0]!.remainingMinutes,
        items: [{ eventKey: 'event-nfp', title: '非农就业人数 · 美国' }],
        dedupeKey: 'calendar-broadcast:xx:2026-12-05T06:00:00.000Z:1440'
      },
      timeZone: TZ
    })
    // 自动正文首行是时刻+还有，对象行紧随其后；手动那一行与它逐字相同。
    const autoLines = automatic['zh-CN']!.body.split('\n')
    expect(autoLines).toHaveLength(2)
    expect(autoLines[1]).toBe(manual.items[0]!.line['zh-CN'])
    expect(manual.rendered['zh-CN']!.title).toBe(automatic['zh-CN']!.title)
  })
})

/**
 * **每条要能看出是什么**（用户 2026-12-04：「哪个是指标？哪个是活动？哪个是事件？」）
 * 与**指标码不许上屏**（同一条截图里漏出了 `CA.UNEMPLOYMENT.NONE.RATE`）。
 */
describe('类型词与名字', () => {
  it('每行都带类型词，三档闭集之一', () => {
    const result = build([
      event({ category: 'economic-indicator' }),
      event({ eventKey: 'speech', title: '央行讲话', category: 'central-bank-activity' }),
      event({ eventKey: 'event', title: '金融事件', category: 'financial-event' })
    ])
    if (result.state !== 'send') throw new Error(result.state)
    // 只看**对象行**（段落首行是「时刻 发布 · 还有多久」，不含类型词，不该被算进来）。
    const lines = result.releases.flatMap((release) => release.lines['zh-CN'])
    expect(lines).toHaveLength(3)
    expect(lines.map((line) => ['经济指标', '央行活动', '金融事件'].find((word) => line.includes(word))))
      .toEqual(['经济指标', '央行活动', '金融事件'])
  })

  it('名表没认出来时不许把指标码印给读者，也不许写「未命名指标」这种空壳词', () => {
    // 名表里没有 CA 的码：适配器会退回码本身，播报这一层必须挡住。
    const result = build([event({ title: 'CA.UNEMPLOYMENT.NONE.RATE', countryName: '加拿大' })])
    if (result.state !== 'send') throw new Error(result.state)
    const body = result.rendered['zh-CN']!.body
    expect(body).not.toContain('CA.UNEMPLOYMENT.NONE.RATE')
    expect(body).toContain('这项发布的名字暂时读不到 · 加拿大')
    expect(body).not.toContain('未命名指标')
  })

  it('手动与自动对同一条发布：去掉时刻后的行文本逐字相同', () => {
    const scheduledAt = '2026-12-05T06:00:00.000Z'
    const manual = build([event({ scheduledAt, category: 'economic-indicator' })])
    if (manual.state !== 'send') throw new Error(manual.state)
    const manualLine = manual.releases[0]!.lines['zh-CN'][0]!
    const automatic = renderCalendarBroadcastSentence({
      candidate: {
        scheduledAt, offsetMinutes: 1440, remainingMinutes: manual.releases[0]!.remainingMinutes,
        items: [{ eventKey: 'event-nfp', title: '非农就业人数 · 美国', category: 'economic-indicator' }],
        dedupeKey: 'calendar-broadcast:x:1440'
      },
      timeZone: TZ
    })
    const autoLine = automatic['zh-CN']!.body.split('\n').at(-1)!
    expect(autoLine).toBe(manualLine)
    // 两条都不带时刻（时刻在段落首行），也都不该带指标码。
    expect(manualLine).not.toContain('12/')
    expect(manualLine).not.toMatch(/[A-Z]{2}\.[A-Z0-9_]+\./)
  })
})
