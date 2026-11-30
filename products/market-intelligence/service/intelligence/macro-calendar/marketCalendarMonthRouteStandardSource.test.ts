import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { isMarketCalendarPage } from '../../../contracts/macro/marketCalendarQueryContracts'
import { createStandardMonthPageReader } from './marketCalendarStandardMonthPage'
import { ensureCalendarStandardTables, upsertCalendarStandardRow }
  from './marketCalendarStandardTable'
import { resolveStandardRowTitle } from '../../wiring/calendarReadings'

/**
 * **月格的数据源边界**（Chief 2026-11-30）：发布日历那屏走的 `marketCalendarPublicPolicy.methods.query`
 * 在注入 `standardMonth` 之后必须返回**标准表**那一页，而不是观测那条。渲染层一个字没改，所以
 * 「这条路由拿到的页里有规则日程与 FOMC」就等于用户那一屏有——不需要启动应用去看。
 *
 * 这条用例替掉了原来的开发诊断日志：日志只回答「收到什么」，这里回答「必须收到什么」。
 */
const seed = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  const base = {
    countryCode: 'GLB', timePrecision: 'date' as const, status: 'scheduled' as const,
    valuesJson: '{}', valueState: 'missing' as const, sourceProviderId: 'macro-structure-rule',
    sourceEventId: 'rule', parserVersion: 'market-structure-rule-v1',
    observedAt: '2026-11-30T00:00:00.000Z', firstSeenAt: '2026-11-30T00:00:00.000Z',
    identityKind: 'code' as const
  }
  // 12-18：四巫日 + 指数季度调整 + 年度重排（规则日程，都不带重要性）。
  for (const [metricKey, eventType] of [
    ['evt.quad-witching', 'financial-event'],
    ['evt.index-quarterly-rebalance', 'financial-event'],
    ['evt.index-annual-reconstitution', 'financial-event']
  ] as const) {
    upsertCalendarStandardRow(database, {
      ...base, metricKey, periodKey: '2026-12-18', scheduledDate: '2026-12-18',
      scheduledAt: '2026-12-18T21:00:00.000Z', timePrecision: 'minute', eventType
    })
  }
  // 12-09：官方议息行（源内身份、只有日期）。
  upsertCalendarStandardRow(database, {
    ...base, countryCode: 'US', metricKey: 'US.FOMC.2026-12-09', identityKind: 'source',
    periodKey: '2026-12-09', scheduledDate: '2026-12-09', timePrecision: 'date',
    eventType: 'central-bank-activity', sourceProviderId: 'macro-calendar-fed', sourceEventId: 'US.FOMC.2026-12-09'
  })
  return database
}

describe('月格路由注入标准表读口后的月页', () => {
  it('carries the rule schedule on 12-18 and the FOMC decision on 12-09', () => {
    const database = seed()
    const reader = createStandardMonthPageReader({
      database,
      resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale),
      dayNotes: () => ({ state: 'disabled', notes: [] })
    })
    const page = reader.queryMonth({ month: '2026-12', locale: 'zh', asOf: '2026-11-30T00:00:00.000Z' })
    expect(isMarketCalendarPage(page, { month: '2026-12', locale: 'zh', asOf: '2026-11-30T00:00:00.000Z' })).toBe(true)
    if (page.state !== 'available') throw new Error('unavailable')
    const on = (day: string) => page.events.filter((event) => event.scheduledAt.startsWith(day))
    expect(on('2026-12-18').length).toBeGreaterThanOrEqual(3)
    expect(on('2026-12-18').some((event) => event.eventNameKey === 'evt.quad-witching')).toBe(true)
    const fomc = on('2026-12-09').find((event) => event.eventNameKey === 'US.FOMC.2026-12-09')
    expect(fomc).toBeDefined()
    // 名字必须是「议息会议」，不是那串码：月格拿到的就是这个名字。
    expect(fomc!.title).toBe('议息会议')
  })
})
