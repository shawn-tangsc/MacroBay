import { describe, expect, it } from 'vitest'

import { buildIntradayReviewPrompt, matchIntradayReviewTrigger } from './intradayReviewBase'

describe('intradayReview trigger', () => {
  it('matches only the exact intraday-review key', () => {
    expect(matchIntradayReviewTrigger({ triggerKey: 'market-open.intraday-review' })?.analysisId).toBe('intraday-review')
    expect(matchIntradayReviewTrigger({ triggerKey: 'schedule.daily.open' })).toBeUndefined()
    expect(matchIntradayReviewTrigger({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(matchIntradayReviewTrigger({ triggerKey: 'market-open.intraday-review.extra' })).toBeUndefined()
  })

  it('builds a single-call prompt spec with the intradayReview contract', async () => {
    const spec = await buildIntradayReviewPrompt({} as never)
    expect(spec.profileId).toBe('intraday-review')
    expect(spec.outputContract).toContain('intradayReview')
    expect(spec.outputContract).toContain('happened')
    expect(spec.outputContract).toContain('standing')
    expect(spec.outputContract).toContain('holds | not-holds | unclear')
    expect(spec.outputContract).toContain('readingRefs')
    expect(spec.outputContract).not.toContain('strategyCall')
    expect(spec.outputContract).toContain('postCard')
  })
})
