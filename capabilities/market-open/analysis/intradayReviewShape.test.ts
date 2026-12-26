import { describe, expect, it } from 'vitest'

import {
  intradayReviewDefectOf,
  intradayReviewUnknownReadingRefs,
  parseIntradayReviewOutput,
  resolveIntradayReviewReferences,
  type IntradayReviewValidationContext
} from './intradayReviewShape'

const context: IntradayReviewValidationContext = {
  instruments: ['btc', 'eth'],
  factIdByHandle: new Map([['f1', 'mi-fact-1'], ['f2', 'mi-fact-2']])
}

function output(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    intradayReview: {
      schemaVersion: 1,
      happened: { text: 'x', readingRefs: ['f1'] },
      implication: { text: 'x', readingRefs: ['f2'] },
      standing: [
        { instrument: 'btc', value: 'holds' },
        { instrument: 'eth', value: 'unclear' }
      ],
      watchNext: { text: 'x' },
      ...overrides
    }
  }
}

describe('intradayReview shape', () => {
  it('accepts the four-section output and resolves fact handles', () => {
    const parsed = parseIntradayReviewOutput(output(), context)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(resolveIntradayReviewReferences(parsed.value, context).happened.readingRefs).toEqual(['mi-fact-1'])
  })

  it('rejects extra top-level keys and a missing intradayReview', () => {
    expect(parseIntradayReviewOutput({ ...output(), conclusion: {} }, context).ok).toBe(false)
    expect(parseIntradayReviewOutput({}, context).ok).toBe(false)
  })

  it('requires standing for exactly the instruments with a 24h judgment', () => {
    const missing = output({ standing: [{ instrument: 'btc', value: 'holds' }] })
    expect(parseIntradayReviewOutput(missing, context).ok).toBe(false)
    const extra = output({
      standing: [
        { instrument: 'btc', value: 'holds' },
        { instrument: 'eth', value: 'holds' },
        { instrument: 'sol', value: 'holds' }
      ]
    })
    expect(parseIntradayReviewOutput(extra, context).ok).toBe(false)
    const dup = output({
      standing: [
        { instrument: 'btc', value: 'holds' },
        { instrument: 'btc', value: 'holds' }
      ]
    })
    expect(parseIntradayReviewOutput(dup, context).ok).toBe(false)
  })

  it('rejects unknown standing values and missing reading refs', () => {
    const badValue = output({
      standing: [
        { instrument: 'btc', value: 'invalidated' },
        { instrument: 'eth', value: 'unclear' }
      ]
    })
    expect(parseIntradayReviewOutput(badValue, context).ok).toBe(false)
    const noRefs = output({ happened: { text: 'x', readingRefs: [] } })
    expect(parseIntradayReviewOutput(noRefs, context).ok).toBe(false)
  })

  it('keeps unknown fact references out of shape failure and reports them as fact defects', () => {
    const badRef = output({ implication: { text: 'x', readingRefs: ['f9'] } })
    const parsed = parseIntradayReviewOutput(badRef, context)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(intradayReviewUnknownReadingRefs(parsed.value, context)).toEqual(['f9'])
  })

  it('does not check prose wording', () => {
    expect(parseIntradayReviewOutput(output({
      happened: { text: '一', readingRefs: ['f1'] },
      implication: { text: '二', readingRefs: ['f2'] },
      watchNext: { text: '三' }
    }), context).ok).toBe(true)
  })
})

describe('intradayReviewDefectOf', () => {
  it('returns a named defect for a missing intradayReview', () => {
    expect(intradayReviewDefectOf({})).toBe('shape:intradayReview')
  })
})
