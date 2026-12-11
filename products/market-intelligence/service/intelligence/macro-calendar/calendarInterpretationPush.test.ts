import { describe, expect, it } from 'vitest'

import {
  buildCalendarInterpretationRequest, calendarInterpretationNotifTitle, renderCalendarInterpretationNotification,
  CALENDAR_INTERPRETATION_EVENT_ID
} from './calendarInterpretationPush'
import { calendarBroadcastInterpretationMaxChars } from './calendarReleaseBroadcast'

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
    expect(content!['zh-CN']!.title).toBe(calendarInterpretationNotifTitle('zh-CN'))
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

  it('超长按播报同一上限截断，末尾留省略号（不改那个数即等价）', () => {
    const long = '甲'.repeat(calendarBroadcastInterpretationMaxChars + 40)
    const content = renderCalendarInterpretationNotification({ eventName: 'CPI', 'zh-CN': long })!
    const body = content['zh-CN']!.body
    expect(body.endsWith('…')).toBe(true)
    expect(body).not.toContain('甲'.repeat(calendarBroadcastInterpretationMaxChars + 1))
  })
})

describe('解读出稿的通知提交形状', () => {
  it('事件类型与去重键：事件键 + dataKey（同一份数据只推一次，重试出新稿是新键）', () => {
    const content = renderCalendarInterpretationNotification({ eventName: 'CPI', 'zh-CN': '正文' })!
    const request = buildCalendarInterpretationRequest({
      eventKey: 'uuid-a', dataKey: 'hash-1', content, occurredAt: '2026-12-11T08:24:00.000Z'
    })
    expect(request.eventTypeId).toBe(CALENDAR_INTERPRETATION_EVENT_ID)
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { eventKey: 'uuid-a', dataKey: 'hash-1' } })
    // 只送手机：按次收窄到 channel（批准表里有 center/toast/channel）。
    expect(request.narrowedDisruptionLevels).toEqual(['channel'])
  })
})
