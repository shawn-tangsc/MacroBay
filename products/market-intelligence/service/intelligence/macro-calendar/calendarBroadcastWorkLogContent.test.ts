import { describe, expect, it } from 'vitest'

import {
  CALENDAR_BROADCAST_AWAITING, CALENDAR_BROADCAST_CONSENSUS_MISSING, CALENDAR_BROADCAST_WORK_LOG_TRIGGER,
  calendarBroadcastWorkLogContentOf
} from './calendarBroadcastWorkLogContent'

/**
 * 殿上播报行必须有内容（用户 2026-12-11）。四条判据：
 * ① 参数化（期次与发布日分开、不拼句子）；② 快照（只有预期 + 待公布，没有实际/偏离/方向词）；
 * ③ 三处「没有」不互相顶替；④ 一条记录一个事件。
 */
describe('播报进殿：对象与摘要', () => {
  const base = {
    eventKey: '529d6d7d-29a6-4a42-bceb-fea769d63fca',
    eventName: 'CPI 年率', periodKey: '2026-11', scheduledAt: '2026-12-10T13:30:00.000Z', consensus: '3.7%'
  }

  it('对象是参数不是句子：期次与发布日分开，期次不换算成月份', () => {
    const content = calendarBroadcastWorkLogContentOf(base)
    expect(content.titleParams).toEqual({
      trigger: CALENDAR_BROADCAST_WORK_LOG_TRIGGER,
      object: 'CPI 年率',
      period: '2026-11 期',
      releasedOn: '12-10 发布'
    })
    // 期次与发布日是两件事：12-10 发的是 11 月期，参数里不许出现「12 月」这种写法。
    expect(JSON.stringify(content.titleParams)).not.toContain('12 月')
  })

  it('摘要是发布前快照：只有预期与待公布，没有实际值、偏离、方向词', () => {
    const { payload } = calendarBroadcastWorkLogContentOf(base)
    expect(payload.summary).toBe(`预期 3.7% · ${CALENDAR_BROADCAST_AWAITING}`)
    for (const word of ['实际', '高于', '低于', '偏离', '符合预期']) {
      expect(payload.summary).not.toContain(word)
    }
  })

  it('预期取不到 → 固定说法，且方向词一个都不许出现', () => {
    const { payload } = calendarBroadcastWorkLogContentOf({ ...base, consensus: undefined })
    expect(payload.summary).toBe(CALENDAR_BROADCAST_CONSENSUS_MISSING)
    for (const word of ['高于', '低于', '偏离']) expect(payload.summary).not.toContain(word)
  })

  it('三处「没有」不互相顶替：事件名缺 → 不给 object；整条定位不到 → eventLocated=false', () => {
    const noName = calendarBroadcastWorkLogContentOf({ ...base, eventName: undefined })
    expect(noName.titleParams).not.toHaveProperty('object')
    // 有事件、只是名字取不到：不是「定位不到」。
    expect(noName.titleParams).not.toHaveProperty('situation')

    const notLocated = calendarBroadcastWorkLogContentOf({ ...base, eventKey: '' })
    expect(notLocated.titleParams.situation).toBe('event-not-located')
  })

  it('一条记录一个事件：只产出这一批的那一个对象，摘要只讲这一条', () => {
    const content = calendarBroadcastWorkLogContentOf(base)
    expect(Object.keys(content.titleParams).filter((key) => key === 'object')).toHaveLength(1)
    expect(content.payload.summary).toBe(`预期 3.7% · ${CALENDAR_BROADCAST_AWAITING}`)
  })
})

/**
 * 一条播报可能包含多件事（非农、失业率、时薪常同刻发布）——只取第一条会让管理者以为当时只播了一件。
 */
describe('一条播报多件事', () => {
  it('三条并列写出来；超过三条写「首条等 N 条」，仍是一条记录', () => {
    const three = calendarBroadcastWorkLogContentOf({
      eventKey: 'k', objects: ['非农就业', '失业率', '平均时薪'], periodKey: '2026-11', scheduledAt: '2026-12-10T13:30:00.000Z'
    })
    expect(three.titleParams.object).toBe('非农就业 + 失业率 + 平均时薪')
    const many = calendarBroadcastWorkLogContentOf({
      eventKey: 'k', objects: ['非农就业', '失业率', '平均时薪', 'U6'], periodKey: '2026-11'
    })
    expect(many.titleParams.object).toBe('非农就业 等 4 条')
    expect(many.titleParams.period).toBe('2026-11 期')
  })
})
