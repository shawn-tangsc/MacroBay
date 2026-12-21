import { describe, expect, it } from 'vitest'

import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

import { MARKET_OPEN_SESSION_SLOTS_JOB } from './jobIds'
import { marketOpenSessionSlotsJobDefinition } from './sessionSlotJobDefinition'
import { analysisSlotTickPolicy } from './sessionSlotTick'

describe('marketOpenSessionSlotsJobDefinition', () => {
  it('manifest job id matches the definition built with the injected product namespace', () => {
    const productId = MARKET_OPEN_SESSION_SLOTS_JOB.split('.')[0] ?? ''
    expect(marketOpenSessionSlotsJobDefinition(productId).id).toBe(MARKET_OPEN_SESSION_SLOTS_JOB)
    expect(MARKET_OPEN_SESSION_SLOTS_JOB.endsWith('.analysisSessionSlots')).toBe(true)
  })

  it('keeps the migration-phase job id string and tick cadence', () => {
    const definition = marketOpenSessionSlotsJobDefinition('demo-product')
    expect(definition.id).toBe(jobDefinitionIdOf('demo-product', 'analysisSessionSlots'))
    expect(definition.handlerId).toBe(definition.id)
    expect(definition.owner).toBe('product')
    expect(definition.productId).toBe('demo-product')
    expect(definition.trigger).toEqual({
      kind: 'interval',
      intervalMs: analysisSlotTickPolicy.intervalMs,
      anchor: 'lastComplete'
    })
    expect(definition.payload).toEqual({})
  })

  it('gives every product namespace its own id without hardcoding a product token', () => {
    expect(marketOpenSessionSlotsJobDefinition('other').id)
      .not.toBe(marketOpenSessionSlotsJobDefinition('demo-product').id)
  })
})
