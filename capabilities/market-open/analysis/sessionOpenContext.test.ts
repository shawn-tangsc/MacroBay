import { expect, it } from 'vitest'

import { analysisSessionContext, sessionBriefForTriggerKey } from './sessionOpenContext'

/**
 * 盘口常态（② 层随包搬入）：三场各写一遍、互补成同一句话，且只从槽位触发键解析。
 * 产品侧 `analysisModelPrompt.sessionOpen.test.ts` 另测这些先验如何进入提示词。
 */
it('describes every open once, as a prior to test rather than a conclusion', () => {
  for (const slot of ['asia', 'europe', 'us'] as const) {
    const brief = analysisSessionContext[slot]
    expect(brief.slot).toBe(slot)
    expect(brief.localTime).toMatch(/^\d{2}:00$/)
    expect(brief.liquidity.length).toBeGreaterThan(0)
    expect(brief.typicalVolatility.length).toBeGreaterThan(0)
    expect(brief.typicalTradingStyle.length).toBeGreaterThan(0)
    expect(brief.dominantDrivers.length).toBeGreaterThan(0)
    expect(brief.checkpoints.length).toBeGreaterThan(0)
  }
  // The three opens must not be described by the same words, or the difference the reader asked for
  // is not in the prompt at all.
  expect(new Set(['asia', 'europe', 'us'].map(slot => analysisSessionContext[slot as 'asia'].typicalTradingStyle)).size).toBe(3)
  expect(new Set(['asia', 'europe', 'us'].map(slot => analysisSessionContext[slot as 'asia'].typicalVolatility)).size).toBe(3)
})

it('resolves a session only from a slot trigger key', () => {
  expect(sessionBriefForTriggerKey('schedule.asia.open')?.label).toBe('亚洲盘')
  expect(sessionBriefForTriggerKey('schedule.europe.open')?.label).toBe('欧洲盘')
  expect(sessionBriefForTriggerKey('schedule.us.open')?.label).toBe('美洲盘')
  for (const key of ['manual.refresh', 'calendar.refresh', 'staleness.floor', null, undefined]) {
    expect(sessionBriefForTriggerKey(key), String(key)).toBeNull()
  }
})
