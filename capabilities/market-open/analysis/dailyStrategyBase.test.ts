import { describe, expect, it } from 'vitest'

import { matchDailyStrategyTrigger, buildDailyStrategyPrompt } from './dailyStrategyBase'

describe('dailyStrategy trigger', () => {
  it('matches the 08:00 daily key and unbound manual refresh only', () => {
    expect(matchDailyStrategyTrigger({ triggerKey: 'schedule.daily.open' })?.analysisId).toBe('daily-strategy')
    expect(matchDailyStrategyTrigger({ triggerKey: 'manual.refresh' })?.analysisId).toBe('daily-strategy')
    expect(matchDailyStrategyTrigger({ triggerKey: 'manual.initial' })?.analysisId).toBe('daily-strategy')
    expect(matchDailyStrategyTrigger({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(matchDailyStrategyTrigger({ triggerKey: 'schedule.europe.open' })).toBeUndefined()
    expect(matchDailyStrategyTrigger({ triggerKey: 'schedule.us.open' })).toBeUndefined()
    expect(matchDailyStrategyTrigger({ triggerKey: 'manual.refresh', moduleId: 'market-state' })).toBeUndefined()
    expect(matchDailyStrategyTrigger({ triggerKey: 'market-open.intraday-review' })).toBeUndefined()
  })

  it('builds a single-call prompt spec with the strategyCall contract and configured instruments', async () => {
    const spec = await buildDailyStrategyPrompt({} as never)
    expect(spec.profileId).toBe('daily-strategy')
    expect(spec.outputContract).toContain('strategyCall')
    expect(spec.outputContract).toContain('readingRefs')
    expect(spec.outputContract).toContain('1h-close')
    expect(spec.outputContract).toContain('btc')
    expect(spec.outputContract).toContain('eth')
    expect(spec.outputContract).toContain('postCard')
    expect(spec.sections.map(section => section.id)).toContain('guide')
  })
})
