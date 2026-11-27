import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { assessMarketCalendarSurprise, toCalendarSurpriseView } from '../../../contracts/macro/marketCalendarSurprise'
import { createMacroCalendarWriteActions } from './macroCalendarWriteActions'
import { createMacroCalendarRepository } from './macroCalendarRepository'
import type { MacroCalendarRevision } from './macroCalendarContracts'
import type { MacroCalendarRepository } from './macroCalendarRepository'
import { createMacroCalendarValueOverrideCache, createMacroCalendarValueOverrideStore, type MacroCalendarValueOverride } from './macroCalendarValueOverrideStore'
import { createMacroEconomicCalendarQueryService, macroEconomicCalendarQueryPolicy } from './macroEconomicCalendarQueryService'

const manualBlsIcs = {
  preview: () => ({ state: 'failed', failureCode: 'invalid-file' }),
  import: () => ({ state: 'failed', failureCode: 'invalid-file' })
} as never

const asOf = '2026-12-10T00:00:00.000Z'
const writtenAt = '2026-12-09T20:00:00.000Z'
const eventKey = 'US.FOMC.2026-12-09'

/** A released Fed decision: the official three publish no expectation, so a manual one is the only one. */
function fed(overrides: Partial<MacroCalendarRevision> = {}): MacroCalendarRevision {
  return {
    revisionId: 'fed-1', eventKey, releaseGroupKey: eventKey, eventFamily: 'fomc', eventNameKey: 'fomc', countryCode: 'US',
    importance: 'high', periodKey: '2026-12-09', scheduledDate: '2026-12-09', lifecycleState: 'released',
    revisionKind: 'official-release', providerId: 'macro-calendar-fed',
    descriptorId: macroEconomicCalendarQueryPolicy.fedDecisionDescriptorId,
    actual: { displayValue: '3.1%', numericValue: 3.1, unit: 'percent' },
    publishedAt: '2026-12-09T19:00:00.000Z',
    detectedAt: '2026-12-09T19:01:00.000Z', recordedAt: '2026-12-09T19:01:00.000Z',
    sourceUrl: 'https://official.invalid/decision', evidenceHash: 'decision-evidence', evidenceRefs: [],
    snapshotHash: 'decision-hash', parserVersion: 'fixture-v1', caveats: [], ...overrides
  }
}

function createRepository(seed: readonly MacroCalendarRevision[]) {
  return {
    listEffectiveMonthAsOf: () => seed,
    getEffectiveEventAsOf: () => seed[0]
  } as unknown as MacroCalendarRepository
}

function memoryStorage(seed: readonly MacroCalendarValueOverride[] = []) {
  let rows = [...seed]
  return {
    readAll: async () => [...rows],
    writeAll: async (next: MacroCalendarValueOverride[]) => { rows = [...next] },
    rows: () => rows
  }
}

/** A cache that already holds what is on disk, the way main seeds it before the first query. */
async function overridesOf(seed: readonly MacroCalendarValueOverride[] = []) {
  const storage = memoryStorage(seed)
  const store = createMacroCalendarValueOverrideStore(storage)
  const cache = createMacroCalendarValueOverrideCache(store)
  await cache.refresh()
  return { storage, store, cache }
}

describe('manual consensus and actual values in the calendar view', () => {
  it('lets what the reader entered win over the source, and says so instead of keeping a second copy', async () => {
    const { cache } = await overridesOf([{ eventKey, actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, updatedAt: writtenAt }])
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })
    const result = service.queryMonth({ month: '2026-12', asOf })
    const event = result.state === 'available' ? result.events[0] : undefined

    expect(event?.actual?.displayValue).toBe('3.5%')
    expect(event?.consensus?.displayValue).toBe('3.4%')
    expect(event?.consensusState).toBe('available')
    expect(event?.valueSources).toEqual({ actual: 'manual', consensus: 'manual', updatedAt: writtenAt })
    // The expectation now exists, so the row can state a direction: 3.5 against 3.4 is a beat.
    expect(event?.surprise).toBe('beat')
    // No second copy of the reader's number anywhere in the public view.
    expect(JSON.stringify(event)).not.toMatch(/manualActual|manualConsensus|readerActual/)
  })

  it('marks only the side the reader filled, leaving the other side attributed to the source', async () => {
    const { cache } = await overridesOf([{ eventKey, consensus: { displayValue: '3.4%' }, updatedAt: writtenAt }])
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })
    const month = service.queryMonth({ month: '2026-12', asOf })
    const event = month.state === 'available' ? month.events[0] : undefined

    expect(event?.actual?.displayValue).toBe('3.1%')
    expect(event?.consensus?.displayValue).toBe('3.4%')
    expect(event?.valueSources).toEqual({ actual: 'source', consensus: 'manual', updatedAt: writtenAt })
    expect(event?.surprise).toBe('miss')
  })

  it('computes the expectation gap with the one existing assessment, exactly', async () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [['3.5%', '3.4%'], ['2.9%', '3.4%'], ['3.4%', '3.4%'], ['3.5%', '3.4']]
    for (const [actual, consensus] of pairs) {
      const { cache } = await overridesOf([{ eventKey, actual: { displayValue: actual }, consensus: { displayValue: consensus }, updatedAt: writtenAt }])
      const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })
      const result = service.queryMonth({ month: '2026-12', asOf })
      const expected = toCalendarSurpriseView(assessMarketCalendarSurprise({ displayValue: actual }, { displayValue: consensus }))
      expect(result.state === 'available' && result.events[0]?.surprise, `${actual} vs ${consensus}`).toBe(expected)
    }
  })

  it('leaves a row with no reader value exactly as it was, down to the absent key', async () => {
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: (await overridesOf()).cache })
    const month = service.queryMonth({ month: '2026-12', asOf })
    const event = month.state === 'available' ? month.events[0] : undefined

    expect(event?.actual).toEqual({ displayValue: '3.1%', numericValue: 3.1, unit: 'percent' })
    expect(event?.consensus).toBeNull()
    expect(event?.consensusState).toBe('unavailable')
    expect(event?.surprise).toBe('consensus-unavailable')
    expect(event).not.toHaveProperty('valueSources')
  })

  it('ignores an override written after the instant being queried, so history does not see today\'s note', async () => {
    const { cache } = await overridesOf([{ eventKey, actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, updatedAt: writtenAt }])
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })
    const earlier = service.queryMonth({ month: '2026-12', asOf: '2026-12-09T19:30:00.000Z' })

    expect(earlier.state === 'available' && earlier.events[0]?.actual?.displayValue).toBe('3.1%')
    expect(earlier.state === 'available' && earlier.events[0]).not.toHaveProperty('valueSources')
    // The same override does apply once the query is newer than the write.
    const later = service.getEventDetail({ eventKey, asOf })
    expect(later.state === 'available' && later.event.actual?.displayValue).toBe('3.5%')
  })

  it('applies to the event detail the same way it applies to the month list', async () => {
    const { cache } = await overridesOf([{ eventKey, actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, updatedAt: writtenAt }])
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })
    const detail = service.getEventDetail({ eventKey, asOf })

    expect(detail.state === 'available' && detail.event.valueSources).toEqual({ actual: 'manual', consensus: 'manual', updatedAt: writtenAt })
  })

  it('goes back to the source value the moment the reader clears it, with nothing left in memory', async () => {
    const { store, cache } = await overridesOf()
    const actions = createMacroCalendarWriteActions({ manualBlsIcs, connection: { valueOverrides: cache, valueOverrideStore: store } })
    const service = createMacroEconomicCalendarQueryService({ repository: createRepository([fed()]), valueOverrides: cache })

    expect(await actions.setManualValue({ eventKey, actual: '3.5%', consensus: '3.4%' })).toEqual({ state: 'saved' })
    const withManual = service.queryMonth({ month: '2026-12', asOf })
    expect(withManual.state === 'available' && withManual.events[0]?.actual?.displayValue).toBe('3.5%')

    expect(await actions.clearManualValue({ eventKey })).toEqual({ state: 'cleared' })
    const cleared = service.queryMonth({ month: '2026-12', asOf })
    expect(cleared.state === 'available' && cleared.events[0]?.actual?.displayValue).toBe('3.1%')
    expect(cleared.state === 'available' && cleared.events[0]?.consensus).toBeNull()
    expect(cleared.state === 'available' && cleared.events[0]?.surprise).toBe('consensus-unavailable')
    expect(cleared.state === 'available' && cleared.events[0]).not.toHaveProperty('valueSources')
  })
})

describe('the calendar never writes what a source published', () => {
  it('leaves the revisions table byte-identical across a set and a clear', async () => {
    const repository = createMacroCalendarRepository({ filePath: ':memory:' })
    try {
      repository.appendIfNew(fed())
      const before = repository.inspectStorage()
      const seeded = repository.getEffectiveEventAsOf({ eventKey, asOf })

      const { store, cache } = await overridesOf()
      const actions = createMacroCalendarWriteActions({ manualBlsIcs, connection: { valueOverrides: cache, valueOverrideStore: store } })
      const service = createMacroEconomicCalendarQueryService({ repository, valueOverrides: cache })
      await actions.setManualValue({ eventKey, actual: '3.5%', consensus: '3.4%' })
      service.getEventDetail({ eventKey, asOf })
      await actions.clearManualValue({ eventKey })

      expect(repository.inspectStorage().rowCount).toBe(before.rowCount)
      expect(repository.getEffectiveEventAsOf({ eventKey, asOf })).toEqual(seeded)
    } finally {
      repository.close()
    }
  })
})

describe('one implementation of the expectation gap', () => {
  it('calls the shared assessment exactly once when assembling the view', async () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const source = await readFile(join(here, 'macroEconomicCalendarQueryService.ts'), 'utf8')
    const calls = source.split('\n')
      .filter((line) => !line.trimStart().startsWith('import') && !line.trimStart().startsWith('//') && !line.trimStart().startsWith('*'))
      .join('\n')
      .match(/assessMarketCalendarSurprise\s*\(/g) ?? []
    expect(calls).toHaveLength(1)
    // And no arithmetic on the raw numbers to stand in for it: the service never subtracts values.
    expect(source).not.toMatch(/numericValue\s*[-+*/]/)
  })
})
