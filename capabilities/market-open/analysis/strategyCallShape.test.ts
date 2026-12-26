import { describe, expect, it } from 'vitest'

import {
  parseStrategyCallOutput,
  resolveStrategyCallReferences,
  strategyCallDefectOf,
  strategyCallUnknownReadingRefs,
  type StrategyCallValidationContext
} from './strategyCallShape'

const context: StrategyCallValidationContext = {
  instruments: ['btc', 'eth'],
  publishedAt: '2026-12-26T00:00:00.000Z',
  expiresAt24h: '2026-12-27T00:00:00.000Z',
  factIdByHandle: new Map([['f1', 'mi-fact-1'], ['f2', 'mi-fact-2'], ['f3', 'mi-fact-3']]),
  allowedReadings: ['derivatives:funding-rate-percent:BTC'],
  previousCalls: {
    btc: { state: 'available', direction24h: 'bearish' },
    eth: { state: 'available', direction24h: 'range' }
  }
}

function call(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    instrument: 'btc',
    direction24h: 'bullish',
    allocation24h: 'normal',
    direction7d: 'bullish',
    direction30d: 'range',
    impactOnInstrument: 'x',
    why: { text: 'x', readingRefs: ['f1'] },
    counterEvidence: { text: 'x', readingRefs: ['f2'] },
    weighBack: 'x',
    flipConditions: [{ text: 'x', toDirection: 'bearish', readingRefs: ['f2'] }],
    changeSinceLast: { verdict: 'changed', changed: ['direction'], why: 'x', readingRefs: ['f3'] },
    invalidation24h: [{
      kind: 'price', instrument: 'btc', confirmation: '1h-close', comparator: 'above',
      levelRef: '24h-high', windowEnd: '2026-12-27T00:00:00.000Z'
    }],
    watchpoints: [
      { horizon: '24h', text: 'x' }, { horizon: '7d', text: 'x' }, { horizon: '30d', text: 'x' }
    ],
    ...overrides
  }
}

function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    strategyCall: {
      schemaVersion: 1,
      transmission: {
        links: [{ text: 'x', readingRefs: ['f1'] }, { text: 'x', readingRefs: ['f2'] }],
        dominantDriver: { text: 'x', readingRefs: ['f1'] }
      },
      calls: [
        call(),
        call({
          instrument: 'eth', direction24h: 'range', allocation24h: 'less',
          direction7d: 'range', direction30d: 'range',
          invalidation24h: [{
            kind: 'reading-level', reading: { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' },
            comparator: 'below', level: -0.01, windowEnd: '2026-12-27T00:00:00.000Z'
          }],
          flipConditions: [{ text: 'x', toDirection: 'bullish', readingRefs: ['f2'] }],
          changeSinceLast: { verdict: 'maintain', changed: [], why: 'x', readingRefs: ['f3'] }
        })
      ]
    },
    ...overrides
  }
}

describe('strategyCall shape', () => {
  it('accepts a valid single-call output and resolves fact handles to stored ids', () => {
    const parsed = parseStrategyCallOutput(draft(), context)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const resolved = resolveStrategyCallReferences(parsed.value, context)
    expect(resolved.calls[0]!.why.readingRefs).toEqual(['mi-fact-1'])
    expect(resolved.calls[0]!.counterEvidence.readingRefs).toEqual(['mi-fact-2'])
    expect(resolved.calls[1]!.changeSinceLast!.readingRefs).toEqual(['mi-fact-3'])
  })

  it('rejects extra top-level keys and a missing strategyCall', () => {
    expect(parseStrategyCallOutput({ ...draft(), conclusion: {} }, context).ok).toBe(false)
    expect(parseStrategyCallOutput({}, context).ok).toBe(false)
  })

  it('rejects an instrument set that differs from the configured set', () => {
    const bad = draft()
    ;(bad.strategyCall as { calls: unknown[] }).calls = [call()]
    expect(parseStrategyCallOutput(bad, context).ok).toBe(false)
    const extra = draft()
    ;(extra.strategyCall as { calls: unknown[] }).calls = [call(), call({ instrument: 'sol' })]
    expect(parseStrategyCallOutput(extra, context).ok).toBe(false)
  })

  it('rejects no-call without a reason or with an allocation', () => {
    const noReason = draft()
    const target = (noReason.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!
    target.direction24h = 'no-call'
    target.allocation24h = null
    target.invalidation24h = []
    expect(parseStrategyCallOutput(noReason, context).ok).toBe(false)
    const withAllocation = draft()
    const target2 = (withAllocation.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!
    target2.direction24h = 'no-call'
    target2.noCallReason24h = '缺读数'
    target2.invalidation24h = []
    expect(parseStrategyCallOutput(withAllocation, context).ok).toBe(false)
  })

  it('requires 1..3 invalidation conditions with a valid confirmation for a directional 24h call', () => {
    const empty = draft()
    ;((empty.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).invalidation24h = []
    expect(parseStrategyCallOutput(empty, context).ok).toBe(false)

    const noConfirmation = draft()
    const condition = ((noConfirmation.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.invalidation24h as Record<string, unknown>[])[0]!
    delete condition.confirmation
    expect(parseStrategyCallOutput(noConfirmation, context).ok).toBe(false)

    const badConfirmation = draft()
    const bad = ((badConfirmation.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.invalidation24h as Record<string, unknown>[])[0]!
    bad.confirmation = 'close'
    expect(parseStrategyCallOutput(badConfirmation, context).ok).toBe(false)

    const lateWindow = draft()
    const late = ((lateWindow.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.invalidation24h as Record<string, unknown>[])[0]!
    late.windowEnd = '2026-12-27T00:00:01.000Z'
    expect(parseStrategyCallOutput(lateWindow, context).ok).toBe(false)

    const wrongInstrument = draft()
    const wrong = ((wrongInstrument.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.invalidation24h as Record<string, unknown>[])[0]!
    wrong.instrument = 'eth'
    expect(parseStrategyCallOutput(wrongInstrument, context).ok).toBe(false)
  })

  it('rejects reading conditions whose reading is not in the allowed set', () => {
    const bad = draft()
    const target = (bad.strategyCall as { calls: Record<string, unknown>[] }).calls[1]!
    target.invalidation24h = [{
      kind: 'reading-level', reading: { capability: 'sentiment', metric: 'fear-greed-index', subject: 'BTC' },
      comparator: 'above', level: 80, windowEnd: '2026-12-27T00:00:00.000Z'
    }]
    expect(parseStrategyCallOutput(bad, context).ok).toBe(false)
  })

  it('keeps unknown fact references out of shape failure and reports them as fact defects', () => {
    const badWhy = draft()
    ;((badWhy.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.why as Record<string, unknown>).readingRefs = ['f9']
    const parsed = parseStrategyCallOutput(badWhy, context)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(strategyCallUnknownReadingRefs(parsed.value, context)).toEqual(['f9'])
  })

  it('requires flip directions to differ from the current 24h direction and refs to be present', () => {
    const bad = draft()
    ;((bad.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).flipConditions = [
      { text: 'x', toDirection: 'bullish', readingRefs: ['f2'] }
    ]
    expect(parseStrategyCallOutput(bad, context).ok).toBe(false)

    const noRefs = draft()
    ;((noRefs.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).flipConditions = [
      { text: 'x', toDirection: 'bearish', readingRefs: [] }
    ]
    expect(parseStrategyCallOutput(noRefs, context).ok).toBe(false)
  })

  it('checks changeSinceLast against the previous-call state', () => {
    const bad = draft()
    ;((bad.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).changeSinceLast = {
      verdict: 'maintain', changed: [], why: 'x', readingRefs: ['f3']
    }
    // previous was bearish, current is bullish -> must be changed
    expect(parseStrategyCallOutput(bad, context).ok).toBe(false)

    const absent = draft()
    delete ((absent.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).changeSinceLast
    // previous is readable -> changeSinceLast is required
    expect(parseStrategyCallOutput(absent, context).ok).toBe(false)

    const first = draft()
    for (const entry of (first.strategyCall as { calls: Record<string, unknown>[] }).calls) {
      delete entry.changeSinceLast
    }
    expect(parseStrategyCallOutput(first, {
      ...context,
      previousCalls: { btc: { state: 'none' }, eth: { state: 'unreadable' } }
    }).ok).toBe(true)
  })

  it('requires transmission links 2..6 and each link to cite a reading', () => {
    const tooShort = draft()
    ;((tooShort.strategyCall as { transmission: { links: unknown[] } }).transmission.links) = [
      { text: 'x', readingRefs: ['f1'] }
    ]
    expect(parseStrategyCallOutput(tooShort, context).ok).toBe(false)

    const badLink = draft()
    ;((badLink.strategyCall as { transmission: { links: Record<string, unknown>[] } }).transmission.links[0]!).readingRefs = []
    expect(parseStrategyCallOutput(badLink, context).ok).toBe(false)
  })

  it('requires exactly one watchpoint per horizon', () => {
    const missing = draft()
    ;((missing.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).watchpoints = [
      { horizon: '24h', text: 'x' }, { horizon: '7d', text: 'x' }
    ]
    expect(parseStrategyCallOutput(missing, context).ok).toBe(false)

    const duplicate = draft()
    ;((duplicate.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!).watchpoints = [
      { horizon: '24h', text: 'x' }, { horizon: '24h', text: 'x' }, { horizon: '30d', text: 'x' }
    ]
    expect(parseStrategyCallOutput(duplicate, context).ok).toBe(false)
  })

  it('does not check prose wording or content', () => {
    const minimal = draft()
    for (const entry of (minimal.strategyCall as { calls: Record<string, unknown>[] }).calls) {
      entry.why = { text: '一', readingRefs: ['f1'] }
      entry.weighBack = '二'
      entry.impactOnInstrument = '三'
      entry.counterEvidence = { text: '四', readingRefs: [] }
    }
    expect(parseStrategyCallOutput(minimal, context).ok).toBe(true)
  })
})

describe('strategyCallDefectOf', () => {
  it('returns a named defect for a missing strategyCall', () => {
    expect(strategyCallDefectOf({})).toBe('shape:strategyCall')
  })
})
