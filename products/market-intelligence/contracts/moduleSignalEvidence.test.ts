import { describe, expect, it } from 'vitest'

import { moduleSignalPolicy, signalWindow, type ModuleSignal, type SignalCadence } from './moduleSignal'
import {
  moduleSignalEvidencePolicy, mostSevereSkippedEvidence, parseSignalEvidence, queuedSignalEvidence, signalEvidenceJson,
  skippedSignalEvidence, type QueuedSignalEvidence, type SignalWithWindow
} from './moduleSignalEvidence'
import { isSignalLedgerError, signalLedgerErrorCodes } from './signalLedgerErrors'

const intraday: SignalCadence = { kind: 'intraday', bucketMs: 15 * 60_000 }

const signal = (overrides: Partial<ModuleSignal> = {}): ModuleSignal => ({
  version: moduleSignalPolicy.version,
  moduleId: 'open-interest',
  ruleId: 'oi-liquidation-proxy',
  asset: 'btc',
  severity: 'high',
  observedAt: '2026-11-03T02:00:00.000Z',
  cadence: intraday,
  values: { dropPct: -1.9, volumeMultiple: 3.4 },
  dedupeKey: 'open-interest:oi-liquidation-proxy:btc:2026-11-03T02:00:00.000Z',
  readiness: 'available',
  triggerOwner: 'module-signal',
  ...overrides
})

const withWindow = (value: ModuleSignal, amount = 1): SignalWithWindow => ({
  signal: value, window: signalWindow(value.cadence, amount)!
})

describe('signal evidence contract', () => {
  it('writes a skipped row as exactly the four reading keys', () => {
    const evidence = skippedSignalEvidence(withWindow(signal({ severity: 'medium' })))
    // Not "at least": `moduleId`/`ruleId`/`asset` belong to the queued shape, and a skipped row that
    // started carrying them would be a second, undocumented shape.
    expect(Object.keys(evidence).sort()).toEqual([...moduleSignalEvidencePolicy.skippedKeys].sort())
    expect(evidence.severity).toBe('medium')
    expect(evidence.observedAt).toBe('2026-11-03T02:00:00.000Z')
    expect(evidence.window).toEqual({ unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 })
    expect(evidence.values).toEqual({ dropPct: -1.9, volumeMultiple: 3.4 })
  })

  it('writes a queued run as exactly two keys, with one countable entry per signal', () => {
    const evidence = queuedSignalEvidence([
      withWindow(signal({ severity: 'low', observedAt: '2026-11-03T02:15:00.000Z', ruleId: 'oi-quiet' })),
      withWindow(signal({ severity: 'high' })),
      withWindow(signal({ severity: 'medium', observedAt: '2026-11-03T02:10:00.000Z', ruleId: 'oi-mid' }))
    ])
    expect(Object.keys(evidence).sort()).toEqual([...moduleSignalEvidencePolicy.queuedKeys].sort())
    expect(evidence.signalCount).toBe(3)
    expect(evidence.signals).toHaveLength(3)
    for (const entry of evidence.signals) {
      expect(Object.keys(entry).sort()).toEqual([...moduleSignalEvidencePolicy.entryKeys].sort())
    }
    // Most severe first; same severity keeps the earlier observation first.
    expect(evidence.signals.map(entry => entry.severity)).toEqual(['high', 'medium', 'low'])
    expect(evidence.signals[0]!.moduleId).toBe('open-interest')
    expect(evidence.signals[0]!.ruleId).toBe('oi-liquidation-proxy')
    expect(evidence.signals[0]!.asset).toBe('btc')
  })

  it('refuses to write a shape the decision does not carry', () => {
    const skipped = skippedSignalEvidence(withWindow(signal()))
    const queued = queuedSignalEvidence([withWindow(signal())])
    // A skipped decision cannot store a batch, a queued one cannot store a single reading, and usage
    // (`recorded`) is not a signal at all.
    expect(() => signalEvidenceJson('skipped', queued)).toThrowError('signal-evidence-shape-mismatch')
    expect(() => signalEvidenceJson('queued', skipped)).toThrowError('signal-evidence-shape-mismatch')
    expect(() => signalEvidenceJson('recorded', skipped)).toThrowError('signal-evidence-shape-mismatch')
    expect(signalEvidenceJson('recorded', null)).toBeNull()
    expect(signalEvidenceJson('startup.refresh', null)).toBeNull()
    // A by-hand object with an extra key is refused instead of being stored.
    expect(() => signalEvidenceJson('skipped', { ...skipped, moduleId: 'open-interest' } as never)).toThrowError('signal-evidence-shape-mismatch')
  })

  it('round-trips each shape through storage', () => {
    const skipped = skippedSignalEvidence(withWindow(signal()))
    const queued = queuedSignalEvidence([withWindow(signal()), withWindow(signal({ severity: 'low', ruleId: 'oi-quiet' }))])
    expect(parseSignalEvidence('skipped', signalEvidenceJson('skipped', skipped))).toEqual(skipped)
    expect(parseSignalEvidence('queued', signalEvidenceJson('queued', queued))).toEqual(queued)
  })

  it('reads the shape its decision names, and never the other one', () => {
    const skippedJson = signalEvidenceJson('skipped', skippedSignalEvidence(withWindow(signal())))
    const queuedJson = signalEvidenceJson('queued', queuedSignalEvidence([withWindow(signal())]))
    // The defect the decision-first rule prevents: a batch read as one reading yields a plausible
    // object with no signals in it, and the row shows no reason at all.
    expect(parseSignalEvidence('skipped', queuedJson)).toBeNull()
    expect(parseSignalEvidence('queued', skippedJson)).toBeNull()
    expect(parseSignalEvidence('recorded', queuedJson)).toBeNull()
    expect(parseSignalEvidence('unknown', skippedJson)).toBeNull()
  })

  it('rejects a row that no longer matches its shape, instead of reading around the gap', () => {
    const skipped = skippedSignalEvidence(withWindow(signal()))
    const queued = queuedSignalEvidence([withWindow(signal())])
    const { values: _values, ...missingValues } = skipped
    const withExtra = { ...skipped, note: 'not part of the shape' }
    expect(parseSignalEvidence('skipped', JSON.stringify(missingValues))).toBeNull()
    expect(parseSignalEvidence('skipped', JSON.stringify(withExtra))).toBeNull()
    expect(parseSignalEvidence('skipped', 'not-json')).toBeNull()
    expect(parseSignalEvidence('skipped', null)).toBeNull()
    // A count that disagrees with the array is how "1 row, 3 signals" turns into a second truth.
    expect(parseSignalEvidence('queued', JSON.stringify({ ...queued, signalCount: 3 }))).toBeNull()
    expect(parseSignalEvidence('queued', JSON.stringify({ ...queued, signals: [] }))).toBeNull()
    expect(parseSignalEvidence('queued', JSON.stringify({ signalCount: 0, signals: [] }))).toBeNull()
    const [entry] = queued.signals
    const { moduleId: _moduleId, ...entryWithoutModule } = entry!
    expect(parseSignalEvidence('queued', JSON.stringify({ signalCount: 1, signals: [entryWithoutModule] }))).toBeNull()
  })
})

it('carries a trading-day window as its own shape, not as a day count in milliseconds', () => {
  // The ETF rule sums a three-trading-day window; a weekend is not three calendar days, so the window
  // must stay in its own unit and `upperBoundMs` must stay null.
  const daily = signal({
    moduleId: 'etf-flows', ruleId: 'etf-three-day-outflow', asset: null, cadence: { kind: 'trading-day' },
    values: { netFlowUsd: -4.98e8, coveredDays: 3, requiredDays: 3 }
  })
  const evidence = queuedSignalEvidence([{ signal: daily, window: signalWindow(daily.cadence, 3)! }])
  const parsed = parseSignalEvidence('queued', signalEvidenceJson('queued', evidence)) as QueuedSignalEvidence
  expect(parsed.signals[0]!.window).toEqual({ unit: 'trading-days', amount: 3, upperBoundMs: null })
  expect(parsed.signals[0]!.values).toEqual({ netFlowUsd: -4.98e8, coveredDays: 3, requiredDays: 3 })
})

it('carries a calendar-day window with its exact upper bound, and refuses a wrong one', () => {
  // 稳定币是日历日序列（周末也计）：七个日历日的长度是确定的，所以这一档窗口带毫秒上界——
  // 读回来必须还是同一个窗口，否则账本里那条「为什么没分析」的读数会缺一块。
  const capital = signal({
    moduleId: 'capital', ruleId: 'stablecoin-flow', asset: null, cadence: { kind: 'calendar-day' },
    values: { change7dUsd: -1.2e9, coveredDays: 7, requiredDays: 7 }
  })
  const window = signalWindow(capital.cadence, 7)!
  expect(window).toEqual({ unit: 'calendar-days', amount: 7, upperBoundMs: 7 * 86_400_000 })
  const evidence = queuedSignalEvidence([{ signal: capital, window }])
  const parsed = parseSignalEvidence('queued', signalEvidenceJson('queued', evidence)) as QueuedSignalEvidence
  expect(parsed.signals[0]!.window).toEqual(window)
  // 和 `buckets` 那一支同样严：上界与份数对不上就是「几乎一份读数」，写都不许写。
  expect(() => signalEvidenceJson('queued', {
    signalCount: 1,
    signals: [{ ...evidence.signals[0]!, window: { unit: 'calendar-days', amount: 7, upperBoundMs: 86_400_000 } }]
  } as never)).toThrowError('signal-evidence-shape-mismatch')
})

it('refuses a reading it could not read back, instead of storing half a shape', () => {
  const skipped = skippedSignalEvidence(withWindow(signal()))
  const { values: _values, ...withoutValues } = skipped
  // Empty readings, non-finite numbers and a window whose upper bound disagrees with its parts are
  // all "almost a reading" — storing them would make the panel show a blank where a number belongs.
  expect(() => signalEvidenceJson('skipped', withoutValues as never)).toThrowError('signal-evidence-shape-mismatch')
  expect(() => signalEvidenceJson('skipped', { ...skipped, values: {} } as never)).toThrowError('signal-evidence-shape-mismatch')
  expect(() => signalEvidenceJson('skipped', { ...skipped, values: { dropPct: Number.NaN } } as never)).toThrowError('signal-evidence-shape-mismatch')
  expect(() => signalEvidenceJson('skipped', {
    ...skipped, window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 1 }
  } as never)).toThrowError('signal-evidence-shape-mismatch')
  // An empty batch is not a run: `signalCount` would say zero model calls were spent on nothing.
  expect(() => signalEvidenceJson('queued', queuedSignalEvidence([]))).toThrowError('signal-evidence-shape-mismatch')
})

it('keeps the most severe signal when a batch has to become one reading', () => {
  const batch = queuedSignalEvidence([
    withWindow(signal({ severity: 'low', ruleId: 'oi-quiet' })),
    withWindow(signal({ severity: 'high', values: { dropPct: -2.7, volumeMultiple: 3.8 } })),
    withWindow(signal({ severity: 'medium', ruleId: 'oi-mid', observedAt: '2026-11-03T02:05:00.000Z' }))
  ])
  const kept = mostSevereSkippedEvidence(batch)
  expect(kept.severity).toBe('high')
  expect(kept.values).toEqual({ dropPct: -2.7, volumeMultiple: 3.8 })
  // Exactly the four keys a skipped row reads: the batch-only identifiers do not survive the change.
  expect(Object.keys(kept).sort()).toEqual([...moduleSignalEvidencePolicy.skippedKeys].sort())
  expect(() => mostSevereSkippedEvidence(queuedSignalEvidence([]))).toThrowError('signal-evidence-shape-mismatch')
})

it('marks a shape refusal with a stable code, not just a message', () => {
  const skipped = skippedSignalEvidence(withWindow(signal()))
  let caught: unknown
  try {
    signalEvidenceJson('queued', skipped)
  } catch (error) {
    caught = error
  }
  // The receiver branches on this: a shape bug must stay loud and never be read as "another caller
  // won the retry", which is the same kind of error from the outside.
  expect(isSignalLedgerError(caught, signalLedgerErrorCodes.shapeMismatch)).toBe(true)
  expect(isSignalLedgerError(caught, signalLedgerErrorCodes.rewriteRefused)).toBe(false)
})
