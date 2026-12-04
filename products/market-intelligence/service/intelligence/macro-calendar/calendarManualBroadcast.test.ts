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
  it('一级/二级/高重要性照列；低重要性且未分级的不列', () => {
    const result = build([
      event(),
      // 同一时刻的另外两个对象：合成同一条；低重要性单独一条（一小时前一次），所以这里给同一时刻。
      event({ eventKey: 'mid', title: '零售销售', tier: 2, importance: 'medium' }),
      event({ eventKey: 'low', title: '原油库存', tier: undefined, importance: 'low' })
    ])
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items.map((item) => item.title)).toEqual(['非农就业人数 · 美国', '零售销售 · 美国'])
  })

  it('窗口是 24 小时：24 小时内列、超过就不列（不引第二个窗口）', () => {
    // 剩 23 小时 30 分：在窗口内。
    expect(build([event({ scheduledAt: '2026-12-05T11:30:00.000Z' })]).state).toBe('send')
    // 剩 24 小时 30 分：窗口外。
    expect(build([event({ scheduledAt: '2026-12-05T12:30:00.000Z' })]).state).toBe('none')
  })

  it('按时刻升序；超过 8 场写「另有 N 场」', () => {
    const many = Array.from({ length: 10 }, (_, index) => event({
      eventKey: `e${index}`, title: `发布${index}`,
      scheduledAt: new Date(Date.parse(NOW) + (index + 1) * 60 * 60_000).toISOString()
    }))
    const result = build(many)
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.items).toHaveLength(8)
    expect(result.overflow).toBe(2)
    expect(result.rendered['zh-CN']!.body).toContain('另有 2 场')
    // 升序：正文第一行是「接下来…」那句头部，第一个对象紧随其后。
    const lines = result.rendered['zh-CN']!.body.split('\n')
    expect(lines[0]).toContain('接下来')
    expect(lines[1]).toContain('发布0')
  })

  it('24 小时内为空 → 不发空推送，给界面一句人话', () => {
    expect(build([])).toEqual({ state: 'none', reason: 'nothing-in-window' })
  })
})

describe('手动触发：官网链接至多一个', () => {
  it('恰好一场且 verified → 带它的官网页', () => {
    const url = 'https://www.bls.gov/news.release/empsit.nr0.htm'
    const result = build([event({ officialUrl: url })])
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.officialUrl).toBe(url)
    // 正文里不出现 URL：链接只走动作。
    expect(result.rendered['zh-CN']!.body).not.toContain('http')
  })

  it('多场 → 不带链接，也不编一个', () => {
    const result = build([event({ officialUrl: 'https://example.invalid/a' }), event({ eventKey: 'b', title: 'CPI', scheduledAt: '2026-12-05T07:00:00.000Z' })])
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.officialUrl).toBeUndefined()
    expect(result.rendered['zh-CN']!.body).not.toContain('http')
  })
})

describe('手动与自动：同一场发布、同一时刻，措辞逐字一致', () => {
  it('两边用同一批碎片：对象行、时刻、「还有多久」都逐字相同', () => {
    const manual = build([event()])
    expect(manual.state).toBe('send')
    if (manual.state !== 'send') return
    const automatic = renderCalendarBroadcastSentence({
      candidate: {
        scheduledAt: '2026-12-05T06:00:00.000Z', offsetMinutes: 1440,
        remainingMinutes: manual.items[0]!.remainingMinutes,
        items: [{ eventKey: 'event-nfp', title: '非农就业人数 · 美国' }],
        dedupeKey: 'calendar-broadcast:2026-12-05T06:00:00.000Z:1440'
      },
      timeZone: TZ
    })
    // 手动那一行的前两段＝自动正文第一行（时刻与「还有多久」只写一次），对象名在自动正文里也出现。
    const parts = manual.items[0]!.line['zh-CN'].split(' · ')
    const time = parts[0]!
    const remaining = parts[parts.length - 1]!
    const title = parts.slice(1, -1).join(' · ')
    expect(automatic['zh-CN']!.body.split('\n')[0]).toContain(time!)
    expect(automatic['zh-CN']!.body.split('\n')[0]).toContain(remaining!)
    expect(automatic['zh-CN']!.body).toContain(title!)
    // 两边标题同源：都是那枚徽记。
    expect(manual.rendered['zh-CN']!.title).toBe(automatic['zh-CN']!.title)
  })
})
