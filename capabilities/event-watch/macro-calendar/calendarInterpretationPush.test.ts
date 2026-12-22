import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { missingRenderedField } from '@platform/notifications/runtime/notificationSubmitValidation'

import {
  buildCalendarInterpretationRequest, calendarInterpretationNotifTitle, interpretationPeriodLabelOf,
  renderCalendarInterpretationNotification, CALENDAR_INTERPRETATION_EVENT_ID, interpretationObjectOf,
  calendarTableNotificationSentence, registerCalendarNotificationCopyPort, resetCalendarPortsForTest
} from '@capabilities/event-watch'

beforeEach(() => {
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => resetCalendarPortsForTest())

/**
 * 解读出稿推手机（用户 2026-12-11）。四条判据：
 * ① 有正文才提交；② 双语各取各的、不互相顶替；③ 超长按播报同一上限截断；④ 去重键＝事件键 + dataKey。
 */
describe('解读出稿的通知内容', () => {
  it('有正文 → 事件名 + 期次 + 正文首段（标题走播报同款徽记）', () => {
    const content = renderCalendarInterpretationNotification({
      eventName: 'CPI 年率', periodKey: '2026-11',
      'zh-CN': '美国11月CPI同比为3.7%，与预期一致。'
    })
    expect(content).toBeDefined()
    // 标题现在带事件名（用户 2026-12-15）：这里用同一个函数断言，不复制一份字符串。
    expect(content!['zh-CN']!.title).toBe(calendarInterpretationNotifTitle('zh-CN', 'CPI 年率'))
    expect(content!['zh-CN']!.body).toContain('CPI 年率 · 2026-11 期')
    expect(content!['zh-CN']!.body).toContain('3.7%')
  })

  it('正文为空 → 不产出内容（不发「解读生成中」这类占位）', () => {
    expect(renderCalendarInterpretationNotification({ eventName: 'CPI 年率', 'zh-CN': '   ' })).toBeUndefined()
    expect(renderCalendarInterpretationNotification({})).toBeUndefined()
  })

  it('双语各取各的：只有中文时英文那版不出现，也不拿中文顶替', () => {
    const content = renderCalendarInterpretationNotification({
      eventName: 'CPI 年率', 'zh-CN': '中文正文'
    })!
    expect(content['zh-CN']!.body).toContain('中文正文')
    expect(content['en-US']).toBeUndefined()
  })

  it('**全文逐字**：300 字以上也照发全，不截断、不加省略号（用户 2026-12-12）', () => {
    const long = '甲'.repeat(120 + 40)
    const content = renderCalendarInterpretationNotification({ eventName: 'CPI', 'zh-CN': long })!
    const body = content['zh-CN']!.body
    expect(body.endsWith('…')).toBe(false)
    expect(body).toContain(long)
    // 首行仍是「事件名 · 期次」，正文在它下面。
    expect(body.split('\n')[0]).toBe('CPI')
    expect(body.split('\n')[1]).toBe(long)
  })
})

/**
 * **单语成品的提交形状**（2026-12-13 真机 `notification.copy-missing` 的真因）：
 * 平台在「没有 `edition`」时要求中英两份齐全（`missingRenderedField`），而解读是模型按读者语言
 * 写的一篇，只可能有一份。契约给单语言源头的口子就是 `edition.locale`——这里钉住两件事：
 * ① 单语成品必须带上它，**平台才会收**；② 双语都在时不带（那不是「只有一种语言」）。
 */
describe('单语成品：用 edition.locale 标明它是哪一种（否则平台按 copy-missing 拒收）', () => {
  it('只有中文 → 带 edition（locale=zh-CN），平台完整性检查通过', () => {
    const content = renderCalendarInterpretationNotification({ eventName: 'CPI', 'zh-CN': '中文正文' })!
    const request = buildCalendarInterpretationRequest({
      eventKey: 'uuid-a', dataKey: 'hash-1', content, occurredAt: '2026-12-13T05:06:00.000Z', generation: 2
    })
    expect(request.edition).toEqual({
      editionId: 'interpretation:uuid-a:hash-1:2', locale: 'zh-CN'
    })
    // 用平台自己的完整性判据（就是拒收我们的那一条）：带 edition 过，不带就是 en-US.title 缺。
    expect(missingRenderedField(request.rendered!, request.edition?.locale)).toBeUndefined()
    expect(missingRenderedField(request.rendered!, undefined)).toBe('en-US.title')
  })

  it('中英两份都在 → 不带 edition（两份齐全本来就是常规形状）', () => {
    const content = renderCalendarInterpretationNotification({
      eventName: 'CPI', 'zh-CN': '中文正文', 'en-US': 'English body' })!
    const request = buildCalendarInterpretationRequest({
      eventKey: 'uuid-a', dataKey: 'hash-1', content, occurredAt: '2026-12-13T05:06:00.000Z'
    })
    expect(request.edition).toBeUndefined()
    expect(missingRenderedField(request.rendered!, undefined)).toBeUndefined()
  })
})

/**
 * **期次写 `YYYY-MM 期`，不写内部键**（2026-12-15 真机：推送首行是 `… · 2026-M11 期`）。
 * 修订行的内部键是 `2026-M11`，读者认的是 `2026-11`；殿行对象与推送首行共用同一个写法。
 */
describe('期次的读者写法与殿行对象', () => {
  it('2026-M11 → 2026-11 期（推送首行）；日频期次原样', () => {
    expect(interpretationPeriodLabelOf('2026-M11')).toBe('2026-11')
    expect(interpretationPeriodLabelOf('2026-11')).toBe('2026-11')
    expect(interpretationPeriodLabelOf('2026-12-05')).toBe('2026-12-05')
    expect(interpretationPeriodLabelOf(undefined)).toBeUndefined()
    const content = renderCalendarInterpretationNotification({
      eventName: '成屋销售 月率', periodKey: '2026-M11', 'zh-CN': '正文' })!
    expect(content['zh-CN']!.body.split('\n')[0]).toBe('成屋销售 月率 · 2026-11 期')
  })

  it('殿行对象：事件名 · 期次 期；缺名字或期次就不编', () => {
    expect(interpretationObjectOf({ title: '核心 CPI 年率', periodKey: '2026-M11' }))
      .toBe('核心 CPI 年率 · 2026-11 期')
    expect(interpretationObjectOf({ title: '核心 CPI 年率' })).toBe('核心 CPI 年率')
    expect(interpretationObjectOf({ periodKey: '2026-M11' })).toBeUndefined()
    expect(interpretationObjectOf({ title: '   ' })).toBeUndefined()
  })
})

/**
 * **推送标题带事件名**（用户 2026-12-15：六条标题全是「丑牛 · 发布解读」，锁屏上分不出是哪条）。
 * 名字按锁屏宽度截短；拿不到名字就退回不带名字那句（不留悬空的「·」）。
 */
describe('推送标题：丑牛 · 发布解读 · <事件名>', () => {
  it('有名字 → 印出来；中英各一条', () => {
    const zh = renderCalendarInterpretationNotification({
      eventName: 'ISM 服务业', periodKey: '2026-11', 'zh-CN': '正文' })!
    expect(zh['zh-CN']!.title).toBe('🐂 丑牛 · 发布解读 · ISM 服务业')
    const en = renderCalendarInterpretationNotification({
      eventName: 'ISM services', 'en-US': 'body' })!
    expect(en['en-US']!.title).toBe('🐂 Ox · Release interpretation · ISM services')
  })

  it('超长截短：中文 12 字、英文 26 字符，带省略号', () => {
    const long = '很长的服务行业景气指数名称'
    const zh = renderCalendarInterpretationNotification({ eventName: long, 'zh-CN': '正文' })!
    const object = zh['zh-CN']!.title.split(' · ').at(-1)!
    expect([...object].length).toBeLessThanOrEqual(12)
    expect(object.endsWith('…')).toBe(true)
  })

  it('没有名字 → 退回不带名字那句（不留悬空的「·」）', () => {
    const content = renderCalendarInterpretationNotification({ 'zh-CN': '正文' })!
    expect(content['zh-CN']!.title).toBe('🐂 丑牛 · 发布解读')
    expect(content['zh-CN']!.title.endsWith('·')).toBe(false)
  })
})

describe('解读出稿的通知提交形状', () => {
  it('事件类型与去重键：事件键 + dataKey（同一份数据只推一次，重试出新稿是新键）', () => {
    const content = renderCalendarInterpretationNotification({ eventName: 'CPI', 'zh-CN': '正文' })!
    const request = buildCalendarInterpretationRequest({
      eventKey: 'uuid-a', dataKey: 'hash-1', content, occurredAt: '2026-12-11T08:24:00.000Z'
    })
    expect(request.eventTypeId).toBe(CALENDAR_INTERPRETATION_EVENT_ID)
    expect(request.dedupeVars).toEqual({ builder: 'template',
      vars: { eventKey: 'uuid-a', dataKey: 'hash-1', generation: '1' } })
    // 只送手机：按次收窄到 channel（批准表里有 center/toast/channel）。
    expect(request.narrowedDisruptionLevels).toEqual(['channel'])
  })
})
