import { describe, expect, it } from 'vitest'

import { sessionProfileIdForRun } from './analysisRoleBindings'

describe('多问档位选择：带 moduleId 的手动宏观解读落 ust-rates 新五问', () => {
  it('manual.refresh / manual.initial + moduleId ust-rates 落 ust-rates', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' }))
      .toBe('ust-rates')
    expect(sessionProfileIdForRun({ triggerKey: 'manual.initial', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' }))
      .toBe('ust-rates')
  })

  it('日历发布解读（macro-calendar / calendarBroadcast）仍落 calendar-event', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'calendar.refresh', zodiacKey: 'macro-calendar', moduleId: 'macro-calendar' }))
      .toBe('calendar-event')
    expect(sessionProfileIdForRun({ triggerKey: 'signal.macro-calendar.cpi', zodiacKey: 'calendarBroadcast', moduleId: 'macro-calendar' }))
      .toBe('calendar-event')
    expect(sessionProfileIdForRun({ triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar' }))
      .toBe('calendar-event')
  })

  it('利率信号与每日宏观触发仍落 ust-rates', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'signal.ust-rates.curve-shift', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' }))
      .toBe('ust-rates')
    expect(sessionProfileIdForRun({ triggerKey: 'schedule.macro.daily', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' }))
      .toBe('ust-rates')
  })

  it('酉鸡新档非多轮对话：schedule.daily.open / 盘中复判 / 无模块手动刷新都不落旧 session-open 档', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'schedule.daily.open', zodiacKey: 'scheduledOpen', moduleId: null })).toBeUndefined()
    expect(sessionProfileIdForRun({ triggerKey: 'market-open.intraday-review', zodiacKey: 'scheduledOpen', moduleId: null })).toBeUndefined()
    expect(sessionProfileIdForRun({ triggerKey: 'manual.refresh', zodiacKey: 'scheduledOpen', moduleId: null })).toBeUndefined()
    // 带 moduleId 的手动刷新仍先匹配自己的模块映射
    expect(sessionProfileIdForRun({ triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' })).toBe('ust-rates')
  })

  it('辰龙事件交易三档不走多轮对话（否则落到日历发布解读档，输出没有 eventTradePlan）', () => {
    for (const triggerKey of ['event-trade.plan', 'event-trade.conclusion', 'event-trade.expiry-review']) {
      expect(sessionProfileIdForRun({ triggerKey, zodiacKey: 'macro-calendar', moduleId: 'ust-rates' })).toBeUndefined()
      expect(sessionProfileIdForRun({ triggerKey, zodiacKey: 'ust-rates', moduleId: 'ust-rates' })).toBeUndefined()
    }
  })
})
