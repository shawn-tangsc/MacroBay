import { describe, expect, it } from 'vitest'

import { workLogText } from '../../../desktop/shared/i18n/text/pages/workLog'
import {
  CALENDAR_BROADCAST_AWAITING, CALENDAR_BROADCAST_CONSENSUS_MISSING, CALENDAR_BROADCAST_WORK_LOG_TRIGGER,
  calendarBroadcastWorkLogContentOf, calendarBroadcastWorkLogContentOfRecordedRow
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

  it('三处「没有」不互相顶替：事件名缺 → 不给 object；整条定位不到 → payload.situation', () => {
    const noName = calendarBroadcastWorkLogContentOf({ ...base, eventName: undefined })
    expect(noName.titleParams).not.toHaveProperty('object')
    // 有事件、只是名字取不到：不是「定位不到」。
    expect(noName.payload).not.toHaveProperty('situation')

    const notLocated = calendarBroadcastWorkLogContentOf({ ...base, eventKey: '' })
    // 情况码是**内部记录**，不进参数槽（模板没有 `{situation}` 槽，塞进去就是读者可见的参数）。
    expect(notLocated.titleParams).not.toHaveProperty('situation')
    expect(notLocated.payload.situation).toBe('event-not-located')
  })

  it('一条记录一个事件：只产出这一批的那一个对象，摘要只讲这一条', () => {
    const content = calendarBroadcastWorkLogContentOf(base)
    expect(Object.keys(content.titleParams).filter((key) => key === 'object')).toHaveLength(1)
    expect(content.payload.summary).toBe(`预期 3.7% · ${CALENDAR_BROADCAST_AWAITING}`)
  })
})

/**
 * **规则日程没有「机构预期」这回事**（2026-12-13 真库：`期权到期` 那行摘要写着「机构预期未取到」）。
 *
 * 定位不到的事件（期权到期这类规则日程：日期型、没有国家/指标码）从来没被问过预期，
 * 写「未取到」等于说我们查过没查到。要求是**整句不出现**，不是写「不适用」。
 * 红证：把「定位不到就不出这句」的路由去掉 → 摘要又变成那句，本用例红。
 */
describe('不适用预期的对象（规则日程 / 日期型）', () => {
  const expiry = { objects: ['期权到期'], scheduledAt: '2026-12-14T12:00:00.000Z' }

  it('单条规则日程：摘要整句不出现，整行内容里连「预期」两个字都没有', () => {
    const content = calendarBroadcastWorkLogContentOf(expiry)
    expect(content.payload.summary, '不适用就不写，不是写「不适用」').toBeUndefined()
    expect(JSON.stringify(content), '整行内容都不许出现「预期」').not.toContain('预期')
    expect(content.payload.situation).toBe('event-not-located')
  })

  it('多件日期类事项并成一条时同样不写（不是只有单条才不写）', () => {
    const merged = calendarBroadcastWorkLogContentOf({
      objects: ['四巫日', '期权到期', '休市'], scheduledAt: '2026-12-14T12:00:00.000Z' })
    expect(merged.payload.summary).toBeUndefined()
    expect(JSON.stringify(merged)).not.toContain('预期')
  })

  it('情况码不进读者可见的标题：按真实模板渲染，标题里没有这个码', () => {
    const content = calendarBroadcastWorkLogContentOf(expiry)
    const template = workLogText['zh-CN'].title.ox.calendarBroadcast
    const rendered = template.replace(/\{(\w+)\}/gu, (_match, name: string) =>
      String((content.titleParams as Record<string, unknown>)[name] ?? ''))
    expect(rendered).toBe('丑牛 · 日历播报 · 期权到期')
    expect(rendered).not.toContain('event-not-located')
  })
})

/**
 * **日型播报那一行**（Chief 2026-12-13 拍）：`daytype` 说的是**发生日**，不是发布日。
 * ① 摘要用这一行自己的那句话（`明天（12-14）：期权到期`）——定位不到事件时推不出「预期 X」，
 *    但殿里要看得出「当时到底说了什么」；
 * ② 不写 `releasedOn`：期权到期的 12-14 是到期那天，写成「12-14 发布」是把发布概念套在规则日程上。
 * 四档发布播报一个字不改。
 */
describe('日型播报（daytype）：摘要用它自己那句，不写发布日', () => {
  const dayTypeRow = {
    items: ['期权到期'], scheduledAt: '2026-12-14T00:00:00.000Z', objectNames: ['期权到期'],
    slot: 'daytype', summary: '明天（12-14）：期权到期'
  }

  it('摘要 = 这一行 summary 原文（定位不到时不推预期句）', () => {
    const content = calendarBroadcastWorkLogContentOfRecordedRow(dayTypeRow)
    expect(content.payload.summary).toBe('明天（12-14）：期权到期')
    expect(content.payload.situation).toBe('event-not-located')
    expect(JSON.stringify(content)).not.toContain('预期')
  })

  it('不写 releasedOn：整行内容里不出现「发布」', () => {
    const content = calendarBroadcastWorkLogContentOfRecordedRow(dayTypeRow)
    expect(content.titleParams).not.toHaveProperty('releasedOn')
    expect(JSON.stringify(content)).not.toContain('发布')
  })

  it('四档发布播报一个字不改：有 eventKey → 推导摘要 + releasedOn', () => {
    const content = calendarBroadcastWorkLogContentOfRecordedRow({
      items: ['美国 CPI 年率'], scheduledAt: '2026-12-10T13:30:00.000Z',
      itemKeys: ['529d6d7d-29a6-4a42-bceb-fea769d63fca'], objectNames: ['CPI 年率'], slot: '24h',
      summary: '美国 CPI 年率', workLogFacts: { items: [{ periodKey: '2026-11', consensus: '3.7%' }] }
    })
    expect(content.payload.summary).toBe(`预期 3.7% · ${CALENDAR_BROADCAST_AWAITING}`)
    expect(content.titleParams.releasedOn).toBe('12-10 发布')
    expect(content.payload).not.toHaveProperty('situation')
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
