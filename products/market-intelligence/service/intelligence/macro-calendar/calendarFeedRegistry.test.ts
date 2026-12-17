import { describe, expect, it } from 'vitest'

import { calendarFeedCapabilities, calendarFeedRegistry, listCalendarFeeds } from '@capabilities/data-sources'
import { macroCalendarReleaseValueMappings } from './macroCalendarReleaseValueMappingPolicy'
import { fredIndicatorYoYPolicy } from './fredIndicatorYoY'

/**
 * **PCE 月率：发布映射不写，只能由 FRED 补值填**（Chief 2026-11-25 让二选一，这里选「写明」）。
 *
 * 事实：BEA 发布页的解析只认「与去年同期相比」那一句（`beaOfficialReleasePageParser.pioSentencePattern`），
 * 页面上没有我们解析得到的月率数。所以发布映射里只该有年率两行；月率两个码由 FRED 的
 * `PCEPI`/`PCEPILFE` 取 `pch` 补。
 *
 * 三条判据，缺一条这格就又悬着了：
 * 1. 发布映射里**没有** PCE 族的月率行（有 → 说明有人登记了一个没有值来源的映射）；
 * 2. 注册表把这两个码声明成「不发布」，且它们**确实有** FRED 补值来源（否则不是「不发布」，是漏洞）；
 * 3. 任何 feed 声明的「不发布」码，都不许出现在发布映射里（两边不许打架）。
 */
describe('PCE 月率只有 FRED 补值这一条来源', () => {
  const pceMappings = macroCalendarReleaseValueMappings.filter((mapping) => mapping.event === 'pce' || mapping.event === 'core-pce')

  it('BEA 的发布映射里没有 PCE 族的月率行', () => {
    expect(pceMappings.map((mapping) => mapping.metricKey).sort()).toEqual(['US.CORE_PCE.SA.YOY', 'US.PCE.SA.YOY'])
    for (const mapping of pceMappings) {
      expect(mapping.unit, mapping.metricKey).toBe('12-month percent change')
      expect(mapping.metricKey.endsWith('.MOM'), mapping.metricKey).toBe(false)
    }
  })

  it('注册表声明这两个码「不发布」，并且它们真有 FRED 补值来源', () => {
    const declared = calendarFeedRegistry['macro-calendar-bea'].notPublishedMetricKeys ?? []
    expect([...declared].sort()).toEqual(['US.CORE_PCE.SA.MOM', 'US.PCE.SA.MOM'])
    for (const code of declared) {
      // 声明「不发布」却不登记补值来源 = 那个格子永远空着，不是「由 FRED 填」。
      expect(fredIndicatorYoYPolicy.seriesByMetricKey[code as keyof typeof fredIndicatorYoYPolicy.seriesByMetricKey],
        `${code} 声明为不发布，但没有 FRED 补值来源`).toBeDefined()
    }
  })

  it('任何 feed 的「不发布」声明都不与发布映射打架', () => {
    const mapped = new Set(macroCalendarReleaseValueMappings.map((mapping) => mapping.metricKey))
    for (const feed of listCalendarFeeds()) {
      for (const code of feed.notPublishedMetricKeys ?? []) {
        expect(mapped.has(code as never), `${feed.feedId} 声明 ${code} 不发布，发布映射里却有它`).toBe(false)
      }
    }
  })
})

describe('calendar feed registry', () => {
  it('lists official, market, and pending calendar feeds in order', () => {
    expect(listCalendarFeeds().map((feed) => feed.feedId)).toEqual([
      'macro-calendar-fed',
      'macro-calendar-bea',
      'macro-calendar-bls',
      'macro-calendar-narwhal-economic-data',
      'macro-calendar-narwhal-financial-events',
      'macro-calendar-narwhal-central-bank-activities',
      'macro-calendar-narwhal-holidays',
      /* 0xRouter 三路在 2026-11-15 起重新可配置（读者启用才注册定时任务），排在聚合源之后、待接入之前。 */
      'macro-calendar-0xrouter-economic-data',
      'macro-calendar-0xrouter-financial-events',
      'macro-calendar-0xrouter-central-bank-activities',
      'macro-calendar-coinmarketcal'
    ])
  })

  it('marks the official providers as provider-collected', () => {
    expect(calendarFeedRegistry['macro-calendar-fed']).toMatchObject({
      providerId: 'fed',
      owner: 'official',
      collection: 'provider'
    })
  })

  it('marks the Narwhal feeds as product-scheduled market calendar', () => {
    expect(calendarFeedRegistry['macro-calendar-narwhal-economic-data']).toMatchObject({
      providerId: 'narwhal',
      owner: 'market',
      collection: 'job'
    })
  })


  it('registers the holidays feed as its own annual job, not covered by the event feeds', () => {
    expect(calendarFeedRegistry['macro-calendar-narwhal-holidays']).toMatchObject({
      providerId: 'narwhal',
      owner: 'market',
      collection: 'job',
      schedule: { kind: 'job', intervalSeconds: 24 * 60 * 60 }
    })
    expect(calendarFeedRegistry['macro-calendar-narwhal-holidays'].coveredBy).toBeUndefined()
  })

  it('marks CoinMarketCal as pending and not collectable', () => {
    expect(calendarFeedRegistry['macro-calendar-coinmarketcal']).toMatchObject({
      owner: 'pending',
      collection: 'none'
    })
  })

  it('derives capabilities per owner', () => {
    expect(calendarFeedCapabilities('macro-calendar-bls')).toMatchObject({
      canToggle: true,
      runNow: 'provider',
      canTestConnection: true,
      canSyncBlsSchedule: true
    })
    expect(calendarFeedCapabilities('macro-calendar-narwhal-financial-events')).toMatchObject({
      canToggle: true,
      runNow: 'job',
      canTestConnection: true,
      canSyncBlsSchedule: false
    })
    expect(calendarFeedCapabilities('macro-calendar-coinmarketcal')).toMatchObject({
      canToggle: false,
      runNow: 'none',
      canTestConnection: false
    })
  })

  it('returns undefined for an unknown feed', () => {
    expect(calendarFeedCapabilities('unknown')).toBeUndefined()
  })
})
