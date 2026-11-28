import { expect, it } from 'vitest'

import { assertNoSerializedValueObjects } from './briefingDisplayValue'
import { selectMacroCandidates } from './dailyBriefingDocumentMacro'
import { optionsExpirySchedulePolicy } from '../macro-calendar/options-expiry/optionsExpirySchedule'
import { readCalendar } from './dailyBriefingRenderLocalize'
import type { DailyBriefingFactPacket } from './dailyBriefingFactPacket'
import type { DailyBriefingSourceDeps } from './dailyBriefingSource'

/**
 * 线上缺陷（2026-11-18）：标准表那一行的 `values_json.previous` 本身是
 * `'{"displayValue":"4.7%"}'`，日报读日历值时又把它包成 `{ displayValue: … }`，
 * 于是正文印出 `前值 {"displayValue":"4.7%"}`。
 *
 * 判据：值对象进 packet 之前只解释一次 → 文档里 `previous === '4.7%'`；
 * 去掉这道解释，断言必须红（`briefing-display-value-not-localized:<事件>:previous`）。
 */

const marketEvent = {
  eventKey: 'evt-1',
  title: '至9月三个月ILO失业率',
  countryCode: 'GB',
  countryName: '英国',
  scheduledAt: '2026-11-17T07:00:00.000Z',
  importance: 'high',
  eventType: 'economic-indicator',
  providerActual: { displayValue: '4.6%' },
  providerPrevious: { displayValue: '{"displayValue":"4.7%"}' },
  consensus: { displayValue: '4.7%' }
}

const deps = {
  publicQuery: {
    queryMacroEconomicCalendarMonth: async () => ({ state: 'unavailable' as const }),
    queryMarketCalendarMonth: () => ({ state: 'available' as const, events: [marketEvent] })
  }
} as unknown as DailyBriefingSourceDeps

it('explains a serialized calendar value exactly once, where the briefing reads it', async () => {
  const calendar = await readCalendar(deps, '2026-11-18T00:08:03.000Z', 'zh-CN', true)
  expect(calendar.events).toHaveLength(1)
  expect(calendar.events[0]?.previous).toBe('4.7%')
  expect(calendar.events[0]?.actual).toBe('4.6%')
  expect(calendar.events[0]?.consensus).toBe('4.7%')

  // 文档的宏观行就是这些候选：进文档前断言必须通过（坏串在这里就该被拦下）。
  const packet = {
    calendar,
    windowStart: '2026-11-17T00:00:00.000Z',
    windowEnd: '2026-11-18T00:08:03.000Z',
    timeZone: 'Asia/Shanghai'
  } as unknown as DailyBriefingFactPacket
  const macro = selectMacroCandidates(packet)
  expect(macro[0]?.previous).toBe('4.7%')
  expect(() => assertNoSerializedValueObjects({ news: { macro } })).not.toThrow()
})

/**
 * linked 对取档（R44 技术方案 §4.1 末条）：标准行有码、判据更硬，所以它的档先；
 * 标准行未分级才回退官方那条；两边都没有 → 未分级（字段不出现，不兜低也不兜高）。
 */
it('同一次发布的两条记录：档取标准行，标准行没判才回退官方', async () => {
  const official = {
    eventKey: 'off-cpi', titleKey: 'cpi', countryCode: 'US',
    scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z',
    lifecycleState: 'scheduled', actual: null, previous: null, consensus: null
  }
  const linkedMarket = {
    ...marketEvent, eventKey: 'mkt-cpi', countryCode: 'US', scheduledAt: '2026-11-10T13:30:00.000Z',
    importance: 'high',
    officialLink: { officialEventKey: 'off-cpi', officialPeriodKey: '2026-10',
      officialScheduledDate: '2026-11-10', officialScheduledAt: '2026-11-10T13:30:00.000Z',
      officialDetectedAt: '2026-11-01T00:00:00.000Z', timeDisplaySource: 'official-scheduled',
      displayScheduledAt: '2026-11-10T13:30:00.000Z' }
  }
  const linkedDeps = {
    publicQuery: {
      queryMacroEconomicCalendarMonth: async () => ({ state: 'available' as const, events: [official] }),
      queryMarketCalendarMonth: () => ({ state: 'available' as const, events: [linkedMarket] })
    }
  } as unknown as DailyBriefingSourceDeps
  const calendar = await readCalendar(linkedDeps, '2026-11-09T00:00:00.000Z', 'zh-CN', true)
  expect(calendar.events).toHaveLength(1)
  expect(calendar.events[0]!.importance).toBe('high')

  // 标准行没判（不写这个键）→ 回退官方那条的中档。
  const fallbackDeps = {
    publicQuery: {
      queryMacroEconomicCalendarMonth: async () => ({ state: 'available' as const, events: [{ ...official, importance: 'medium' }] }),
      queryMarketCalendarMonth: () => ({ state: 'available' as const,
        events: [{ ...linkedMarket, importance: undefined }] })
    }
  } as unknown as DailyBriefingSourceDeps
  const fallback = await readCalendar(fallbackDeps, '2026-11-09T00:00:00.000Z', 'zh-CN', true)
  expect(fallback.events[0]!.importance).toBe('medium')
})

/**
 * 期权到期是一族「某时刻发生的事」：按事件码放行到「过去 24 小时事件」那一栏，
 * **不整类放开 `financial-event`**（用户 2026-11-28）。
 *
 * 两条断言合起来才是判据：
 * 1. 事件码是 `evt.options-expiry`（库里已有的行就是按这个码写的）——**码改名这条立刻红**，
 *    于是改名那天不会静默退回隐藏（日报不报错、只是又没有它）；
 * 2. 同一行的类别仍是 `financial-event`，不带这个码的金融事件照旧被挡在外面。
 */
it('期权到期按事件码放行，且不放开 financial-event 整类', () => {
  expect(optionsExpirySchedulePolicy.eventKey).toBe('evt.options-expiry')
  const expiry = {
    eventKey: 'evt.options-expiry',
    title: 'BTC/ETH 期权月度到期',
    metricKey: 'evt.options-expiry',
    // 线上就是这一类（`eventType: 'financial-event'`）——这一栏本来把整类挡住，所以放行必须按码。
    category: 'financial-event' as const,
    countryCode: 'GLB',
    scheduledAt: '2026-11-27T08:00:00.000Z',
    importance: 'high',
    lifecycleState: 'scheduled'
  }
  const packetFor = (events: readonly unknown[]): DailyBriefingFactPacket => ({
    calendar: { state: 'available', events },
    windowStart: '2026-11-26T08:30:00.000Z',
    windowEnd: '2026-11-27T08:30:00.000Z',
    timeZone: 'Asia/Shanghai'
  }) as unknown as DailyBriefingFactPacket

  const shown = selectMacroCandidates(packetFor([expiry]))
  expect(shown.map((item) => item.eventKey)).toEqual(['evt.options-expiry'])
  // 行上只有时刻与标题：没有实际值就没有值格（不写破折号、不写「未拿到」）。
  expect(shown[0]?.actual).toBeUndefined()

  // 同一份数据，只把码改掉：整行退回隐藏——证明放行靠的是码，不是类别、不是标题。
  expect(selectMacroCandidates(packetFor([{ ...expiry, metricKey: 'evt.options-expiry-v2' }]))).toHaveLength(0)
  // 别的金融事件（发布会那类）没有被顺手放开。
  expect(selectMacroCandidates(packetFor([{
    ...expiry, eventKey: 'evt.press-conference', metricKey: undefined, title: '某公司发布会'
  }]))).toHaveLength(0)
})
