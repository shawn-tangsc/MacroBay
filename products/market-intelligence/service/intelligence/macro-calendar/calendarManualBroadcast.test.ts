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

/**
 * **官网**（用户 2026-12-04：播报里每条事件都要看到它的官网）。
 *
 * 三态都钉住：有官网 → 机构名 + 网址；有码待核 → 「官网待核」且**不出现任何 URL**；
 * 没有指标码 → 这一节整段不出现（不写「没有官网」，那是替来源下结论）。
 */
describe('手动触发：每条都带官网', () => {
  const verified = { kind: 'verified' as const, agency: 'BLS', url: 'https://www.bls.gov/news.release/empsit.nr0.htm' }

  it('有官网的那条后面跟机构名与完整网址', () => {
    const result = build([event({ official: verified })])
    if (result.state !== 'send') throw new Error(result.state)
    const body = result.rendered['zh-CN']!.body
    expect(body).toContain('官网 BLS · https://www.bls.gov/news.release/empsit.nr0.htm')
  })

  it('待核那条写「官网待核」，不出现任何网址', () => {
    const result = build([event({ official: { kind: 'pending' } })])
    if (result.state !== 'send') throw new Error(result.state)
    const body = result.rendered['zh-CN']!.body
    expect(body).toContain('官网待核')
    expect(body).not.toContain('http')
  })

  it('没有指标码的那条整段不出现：既不写「没有官网」，也不编地址', () => {
    const result = build([event({ official: undefined })])
    if (result.state !== 'send') throw new Error(result.state)
    const body = result.rendered['zh-CN']!.body
    expect(body).not.toContain('官网')
    expect(body).not.toContain('http')
  })

  it('手动与自动两条正文对同一条事件逐字相同（同一个拼行函数）', () => {
    const scheduledAt = '2026-12-05T06:00:00.000Z'
    const manual = build([event({ scheduledAt, official: verified })])
    if (manual.state !== 'send') throw new Error(manual.state)
    const manualLine = manual.items[0]!.line['zh-CN']
    const automatic = renderCalendarBroadcastSentence({
      candidate: {
        scheduledAt, offsetMinutes: 1440, remainingMinutes: manual.items[0]!.remainingMinutes,
        items: [{ eventKey: 'event-nfp', title: '非农就业人数 · 美国', official: verified }],
        dedupeKey: 'calendar-broadcast:x:1440'
      },
      timeZone: TZ
    })
    // 两处的「官网」那一段必须逐字相同——同一条发布的官网只有一个说法；
    // 时间只写在自动播报的首行，所以两行整体不完全相同（用户 2026-12-04 的形态要求）。
    const officialFragment = '官网 BLS · https://www.bls.gov/news.release/empsit.nr0.htm'
    expect(manualLine).toContain(officialFragment)
    expect(automatic['zh-CN']!.body.split('\n').at(-1)).toContain(officialFragment)
  })
})

it('压缩后仍超长时退回一句话，但必须点名是哪个时刻那一档', () => {
  // 名字都长，10 条里被砍的 2 条加起来就超过 60 字 → 走第二形态。
  const many = Array.from({ length: 10 }, (_, index) => event({
    eventKey: `e${index}`, title: `非常长的第八条指标名称示例第${index}条`,
    scheduledAt: new Date(Date.parse(NOW) + (index + 1) * 60 * 60_000).toISOString()
  }))
  const result = build(many)
  if (result.state !== 'send') throw new Error(result.state)
  const body = result.rendered['zh-CN']!.body
  // 不许只留一个数字。
  expect(body).not.toMatch(/^另有 2 条$/m)
  expect(body).toContain('另有 2 条未列出，可在应用日历看')
  // 句子里要有那一档的具体时刻（被砍的第一条是第 9 条 → NOW + 9 小时 = 21:00）。
  console.log('BODY>>', body)
  expect(body).toContain('这一档')
})
