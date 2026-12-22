import { describe, expect, it } from 'vitest'

import { MARKET_OPEN_SESSION_SLOTS_JOB } from './jobIds'
import { marketOpenSessionSlotsJobDefinition } from './sessionSlotJobDefinition'
import { analysisSlotTickPolicy } from './sessionSlotTick'

describe('marketOpenSessionSlotsJobDefinition', () => {
  it('manifest job id matches the definition and keeps the legacy namespace', () => {
    expect(marketOpenSessionSlotsJobDefinition().id).toBe(MARKET_OPEN_SESSION_SLOTS_JOB)
    expect(MARKET_OPEN_SESSION_SLOTS_JOB.endsWith('.analysisSessionSlots')).toBe(true)
  })

  it('keeps the migration-phase job id string, capability ownership and tick cadence', () => {
    const definition = marketOpenSessionSlotsJobDefinition()
    expect(definition.id).toBe(MARKET_OPEN_SESSION_SLOTS_JOB)
    expect(definition.handlerId).toBe(definition.id)
    expect(definition.owner).toBe('capability')
    expect(definition.capabilityId).toBe('market-open')
    expect(definition.trigger).toEqual({
      kind: 'interval',
      intervalMs: analysisSlotTickPolicy.intervalMs,
      anchor: 'lastComplete'
    })
    expect(definition.payload).toEqual({})
  })

  it('does not derive the job id from the product identity', () => {
    expect(marketOpenSessionSlotsJobDefinition().id).toBe(MARKET_OPEN_SESSION_SLOTS_JOB)
  })
})
