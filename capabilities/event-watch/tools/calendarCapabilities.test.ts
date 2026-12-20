import { describe, expect, it } from 'vitest'

import { eventWatchCalendarCapabilities } from './calendarCapabilities'
import { calendarWriteActionRules } from './calendarWriteToolSchemas'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'

describe('event-watch 日历工具声明（归位自产品 agent-capabilities）', () => {
  it('3 个工具声明齐，handlerId 仍拼产品前缀并与原产品聚合一致', () => {
    expect(eventWatchCalendarCapabilities.map(item => item.id)).toEqual([
      'query_macro_calendar',
      'get_calendar_state',
      'operate_macro_calendar'
    ])
    expect(eventWatchCalendarCapabilities.map(item => item.handlerId)).toEqual([
      `${CALENDAR_PRODUCT_ID}.query-macro-calendar`,
      `${CALENDAR_PRODUCT_ID}.get-calendar-state`,
      `${CALENDAR_PRODUCT_ID}.operate-macro-calendar`
    ])
    expect(eventWatchCalendarCapabilities.every(item => item.domain === 'calendar')).toBe(true)
  })

  it('入参/产出 schema 与动作字段规则在位', () => {
    const byId = Object.fromEntries(eventWatchCalendarCapabilities.map(item => [item.id, item]))
    expect(byId.query_macro_calendar?.inputSchema).toMatchObject({ required: ['month', 'asOf'] })
    expect(byId.get_calendar_state?.outputSchema).toMatchObject({ required: ['state', 'providers', 'releaseTimes', 'caveats'] })
    expect(byId.operate_macro_calendar?.outputSchema).toMatchObject({ required: ['revisionBefore', 'revisionAfter', 'changed'] })
    expect(calendarWriteActionRules.operate_macro_calendar?.['set-release-time']).toEqual({
      fields: ['eventKey', 'scheduledAt', 'scheduledDate'],
      required: ['eventKey', 'scheduledAt', 'scheduledDate']
    })
    expect(calendarWriteActionRules.operate_macro_calendar?.['import-manual-ics']).toEqual({
      fields: ['body', 'truncated'], required: ['body']
    })
  })
})
