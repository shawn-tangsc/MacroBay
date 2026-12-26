import { describe, expect, it } from 'vitest'

import { allowedReadingsOfSnapshot, previousCallsOfSnapshot, validateDailyStrategyOutput } from './dailyStrategyValidate'
import { validateIntradayReviewOutput } from './intradayReviewValidate'

function snapshot(facts: Array<Record<string, unknown>> = []): Record<string, unknown> {
  return {
    id: 'snap-1',
    schemaVersion: 1,
    eventGroupId: 'eg-1',
    asOf: '2026-12-26T00:00:00.000Z',
    dataCutoff: '2026-12-26T00:00:00.000Z',
    snapshotHash: 'h',
    profileId: 'p',
    facts,
    missingDomains: [],
    caveats: [],
    evidenceRefs: [],
    sourceHealth: [],
    createdAt: '2026-12-26T00:00:00.000Z',
    policyVersion: 'v'
  }
}

const facts = [
  { factId: 'fact-1', domain: 'funding', subject: 'BTC', metric: 'funding-rate-percent', value: 0.01, unit: 'percent', sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
  { factId: 'fact-2', domain: 'funding', subject: 'BTC', metric: 'open-interest-notional-usd', value: 1, unit: 'USD', sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
  { factId: 'fact-3', domain: 'funding', subject: 'BTC', metric: 'positioning-state', value: 'neutral', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null }
]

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

function strategyOutput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
          flipConditions: [{ text: 'x', toDirection: 'bullish', readingRefs: ['f2'] }],
          invalidation24h: [{
            kind: 'price', instrument: 'eth', confirmation: '1h-close', comparator: 'below',
            levelRef: '24h-low', windowEnd: '2026-12-27T00:00:00.000Z'
          }]
        })
      ],
      ...overrides
    }
  }
}

function ctx(output: unknown, options: { facts?: Array<Record<string, unknown>>; settleContent?: boolean } = {}): never {
  return {
    run: { id: 'run-1', triggerKey: 'schedule.daily.open', moduleId: null, analysisKind: 'market' },
    snapshot: snapshot(options.facts ?? facts),
    output,
    now: '2026-12-26T00:00:00.000Z',
    timeZone: 'UTC',
    ...(options.settleContent === undefined ? {} : { settleContent: options.settleContent })
  } as never
}

describe('allowedReadingsOfSnapshot', () => {
  it('only allows registered readings that exist in the snapshot', () => {
    const snap = snapshot([
      ...facts,
      { factId: 'reg-1', domain: 'sentiment', subject: 'market', metric: 'fear-greed-index', value: 42, unit: 'score', sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
      { factId: 'reg-2', domain: 'cross-asset', subject: 'BTC', metric: 'start-price', value: 90000, unit: 'USDT', sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null }
    ])
    const allowed = allowedReadingsOfSnapshot(snap as never)
    expect(allowed).toContain('derivatives:funding-rate-percent:BTC')
    expect(allowed).toContain('derivatives:open-interest-notional-usd:BTC')
    expect(allowed).toContain('sentiment:fear-greed-index:market')
    expect(allowed).not.toContain('derivatives:positioning-state:BTC')
    expect(allowed).not.toContain('market-watch:start-price:BTC')
    expect(allowed).not.toContain('sentiment:fear-greed-index:BTC')
  })
})

describe('previousCallsOfSnapshot', () => {
  it('reads per-instrument previous state and direction from snapshot facts', () => {
    const snap = snapshot([
      ...facts,
      { factId: 'pc-1', domain: 'cross-asset', subject: 'BTC', metric: 'previous-call-state', value: 'available', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
      { factId: 'pc-2', domain: 'cross-asset', subject: 'BTC', metric: 'previous-call-direction-24h', value: 'bearish', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
      { factId: 'pc-3', domain: 'cross-asset', subject: 'ETH', metric: 'previous-call-state', value: 'unreadable', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null }
    ])
    expect(previousCallsOfSnapshot(snap as never)).toEqual({
      btc: { state: 'available', direction24h: 'bearish' },
      eth: { state: 'unreadable' }
    })
  })
})

describe('validateDailyStrategyOutput', () => {
  it('accepts shape-valid output and resolves fact handles', () => {
    const verdict = validateDailyStrategyOutput(ctx(strategyOutput()))
    expect(verdict.ok).toBe(true)
    if (!verdict.ok) return
    const value = verdict.output as { strategyCall: { calls: Array<{ why: { readingRefs: string[] } }> } }
    expect(value.strategyCall.calls[0]!.why.readingRefs).toEqual(['fact-1'])
  })

  it('rejects reading conditions on facts that exist but are not in the watchable registry', () => {
    const output = strategyOutput()
    ;(output.strategyCall as { calls: Record<string, unknown>[] }).calls[1]!.invalidation24h = [{
      kind: 'reading-level', reading: { capability: 'derivatives', metric: 'positioning-state', subject: 'BTC' },
      comparator: 'above', level: 1, windowEnd: '2026-12-27T00:00:00.000Z'
    }]
    const verdict = validateDailyStrategyOutput(ctx(output))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.errorCode).toBe('analysis-invalid-output-schema')
  })

  it('accepts a registered reading present in the snapshot and rejects one absent from it', () => {
    const registered = [
      ...facts,
      { factId: 'reg-1', domain: 'sentiment', subject: 'market', metric: 'fear-greed-index', value: 42, unit: 'score', sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null }
    ]
    const output = strategyOutput()
    ;(output.strategyCall as { calls: Record<string, unknown>[] }).calls[1]!.invalidation24h = [{
      kind: 'reading-level', reading: { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' },
      comparator: 'above', level: 80, windowEnd: '2026-12-27T00:00:00.000Z'
    }]
    expect(validateDailyStrategyOutput(ctx(output, { facts: registered })).ok).toBe(true)
    // Registered key, but the snapshot does not carry that reading this run.
    const absent = strategyOutput()
    ;(absent.strategyCall as { calls: Record<string, unknown>[] }).calls[1]!.invalidation24h = [{
      kind: 'reading-level', reading: { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' },
      comparator: 'above', level: 80, windowEnd: '2026-12-27T00:00:00.000Z'
    }]
    expect(validateDailyStrategyOutput(ctx(absent, { facts })).ok).toBe(false)
  })

  it('asks once on unknown reading refs and settles with a content note', () => {
    const output = strategyOutput()
    ;(output.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.why = { text: 'x', readingRefs: ['f9'] }
    const first = validateDailyStrategyOutput(ctx(output))
    expect(first.ok).toBe(false)
    if (first.ok) return
    expect(first.errorCode).toBe('analysis-missing-evidence')
    const settled = validateDailyStrategyOutput(ctx(output, { settleContent: true }))
    expect(settled.ok).toBe(true)
    if (!settled.ok) return
    expect(settled.contentNotes?.[0]?.rule).toBe('fact:unknown-reading-ref')
  })

  it('fails shape-invalid output with a named defect', () => {
    const output = strategyOutput()
    ;(output.strategyCall as { calls: unknown[] }).calls = [call()]
    const verdict = validateDailyStrategyOutput(ctx(output))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.errorCode).toBe('analysis-invalid-output-schema')
  })
})

describe('validateIntradayReviewOutput', () => {
  const intradayFacts = [
    ...facts,
    { factId: 'fact-4', domain: 'cross-asset', subject: 'btc', metric: 'original-direction-24h', value: 'bullish', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null },
    { factId: 'fact-5', domain: 'cross-asset', subject: 'eth', metric: 'original-direction-24h', value: 'no-call', unit: null, sourceId: 's', sourceLabel: 's', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', evidenceRefId: null }
  ]

  function intradayOutput(): Record<string, unknown> {
    return {
      intradayReview: {
        schemaVersion: 1,
        happened: { text: 'x', readingRefs: ['f1'] },
        implication: { text: 'x', readingRefs: ['f2'] },
        standing: [{ instrument: 'btc', value: 'holds' }],
        watchNext: { text: 'x' }
      }
    }
  }

  it('accepts standing only for instruments with a 24h judgment', () => {
    const verdict = validateIntradayReviewOutput(ctx(intradayOutput(), { facts: intradayFacts }))
    expect(verdict.ok).toBe(true)
  })

  it('rejects standing that includes a no-call instrument', () => {
    const output = intradayOutput()
    ;(output.intradayReview as { standing: unknown[] }).standing = [
      { instrument: 'btc', value: 'holds' }, { instrument: 'eth', value: 'holds' }
    ]
    const verdict = validateIntradayReviewOutput(ctx(output, { facts: intradayFacts }))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.errorCode).toBe('analysis-invalid-output-schema')
  })

  it('accepts absent or valid postCard and keeps it in the validated output', () => {
    const without = validateIntradayReviewOutput(ctx(intradayOutput(), { facts: intradayFacts }))
    expect(without.ok).toBe(true)
    if (without.ok) expect((without.output as Record<string, unknown>).postCard).toBeUndefined()

    const output = { ...intradayOutput(), postCard: { text: '盘中异动没有推翻今天的判断。' } }
    const verdict = validateIntradayReviewOutput(ctx(output, { facts: intradayFacts }))
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect((verdict.output as Record<string, unknown>).postCard).toEqual({ text: '盘中异动没有推翻今天的判断。' })
    }
  })

  it('ignores empty postCard and rejects malformed postCard by shape', () => {
    for (const empty of [{ text: '' }, { text: '   ' }, {}, null]) {
      const verdict = validateIntradayReviewOutput(ctx({ ...intradayOutput(), postCard: empty }, { facts: intradayFacts }))
      expect(verdict.ok).toBe(true)
      if (verdict.ok) expect((verdict.output as Record<string, unknown>).postCard).toBeUndefined()
    }
    for (const bad of ['一段文字', 42, { text: 123 }, { text: 'x', extra: true }, { body: 'x' }]) {
      const verdict = validateIntradayReviewOutput(ctx({ ...intradayOutput(), postCard: bad }, { facts: intradayFacts }))
      expect(verdict).toMatchObject({
        ok: false,
        errorCode: 'analysis-invalid-output-schema',
        detailCode: 'shape:postCard'
      })
    }
  })

  it('keeps postCard when unknown reading refs settle with a content note', () => {
    const output = intradayOutput()
    ;(output.intradayReview as { happened: { readingRefs: string[] } }).happened.readingRefs = ['f9']
    const settled = validateIntradayReviewOutput(ctx(
      { ...output, postCard: { text: '引用回问后仍保留这张观点卡。' } },
      { facts: intradayFacts, settleContent: true }
    ))
    expect(settled.ok).toBe(true)
    if (settled.ok) {
      expect((settled.output as Record<string, unknown>).postCard).toEqual({ text: '引用回问后仍保留这张观点卡。' })
    }
  })
})

describe('postCard（观点卡）在酉鸡两档输出里的可选形状', () => {
  it('daily-strategy：缺省不报错，合法 postCard 通过并保留', () => {
    const without = validateDailyStrategyOutput(ctx(strategyOutput()))
    expect(without.ok).toBe(true)
    if (without.ok) expect((without.output as Record<string, unknown>).postCard).toBeUndefined()

    const output = { ...strategyOutput(), postCard: { text: '今天 BTC 偏多，管到明天开盘。' } }
    const verdict = validateDailyStrategyOutput(ctx(output))
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect((verdict.output as Record<string, unknown>).postCard).toEqual({ text: '今天 BTC 偏多，管到明天开盘。' })
    }
  })

  it('daily-strategy：空 postCard 按不送忽略，非字符串 / 非对象 / 多余键按形状拒', () => {
    for (const empty of [{ text: '' }, { text: '   ' }, {}, null]) {
      const verdict = validateDailyStrategyOutput(ctx({ ...strategyOutput(), postCard: empty }))
      expect(verdict.ok).toBe(true)
      if (verdict.ok) expect((verdict.output as Record<string, unknown>).postCard).toBeUndefined()
    }
    for (const bad of ['一段文字', 42, { text: 123 }, { text: 'x', extra: true }, { body: 'x' }]) {
      const verdict = validateDailyStrategyOutput(ctx({ ...strategyOutput(), postCard: bad }))
      expect(verdict).toMatchObject({
        ok: false,
        errorCode: 'analysis-invalid-output-schema',
        detailCode: 'shape:postCard'
      })
    }
  })

  it('daily-strategy：未知读数 settle 后 postCard 仍随已校验输出返回', () => {
    const output: Record<string, unknown> = {
      ...strategyOutput(),
      postCard: { text: '读数回问后仍保留这张观点卡。' }
    }
    ;(output.strategyCall as { calls: Record<string, unknown>[] }).calls[0]!.why = { text: 'x', readingRefs: ['f9'] }
    const settled = validateDailyStrategyOutput(ctx(output, { settleContent: true }))
    expect(settled.ok).toBe(true)
    if (settled.ok) {
      expect((settled.output as Record<string, unknown>).postCard).toEqual({ text: '读数回问后仍保留这张观点卡。' })
    }
  })
})
