import { describe, expect, it } from 'vitest'

import { EMPTY_DATA_CHANGED_TARGET, createIntelligenceDataChangedTargetResolver } from './dataChangedJobMap'

const DASHBOARD = { panels: ['dashboard'] as const, sources: [] as const }
const CALENDAR = { panels: ['economic-calendar'] as const, sources: [] as const }

const resolve = createIntelligenceDataChangedTargetResolver({
  byHandlerId: {
    'example.collect': EMPTY_DATA_CHANGED_TARGET,
    'example.normalize': DASHBOARD
  },
  byHandlerPrefix: [['example.refreshCalendar', CALENDAR]],
  collectSourceHandlerId: 'example.collect',
  panelsOfSource: (sourceId) => (sourceId === 'fed-source' ? ['dashboard', 'economic-calendar'] : ['dashboard'])
})

describe('createIntelligenceDataChangedTargetResolver', () => {
  it('looks up an exact handler id', () => {
    expect(resolve({ handlerId: 'example.normalize' })).toEqual(DASHBOARD)
  })

  it('accepts dynamic handler ids by prefix', () => {
    expect(resolve({ handlerId: 'example.refreshCalendar.economic-data' })).toEqual(CALENDAR)
  })

  it('derives the collect target from its payload source and the injected registry panels', () => {
    expect(resolve({ handlerId: 'example.collect', payload: { sourceId: 'fed-source' } }))
      .toEqual({ panels: ['dashboard', 'economic-calendar'], sources: ['fed-source'] })
  })

  it('returns an empty target for a collect payload without a source', () => {
    expect(resolve({ handlerId: 'example.collect', payload: {} })).toEqual(EMPTY_DATA_CHANGED_TARGET)
  })

  it('returns undefined for an unregistered handler so the caller throws instead of skipping', () => {
    expect(resolve({ handlerId: 'example.unknown' })).toBeUndefined()
  })
})
