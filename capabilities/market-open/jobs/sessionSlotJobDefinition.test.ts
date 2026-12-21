import { describe, expect, it } from 'vitest'

import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

import { marketOpenSessionSlotsJobDefinition } from './sessionSlotJobDefinition'
import { analysisSlotTickPolicy } from './sessionSlotTick'

describe('marketOpenSessionSlotsJobDefinition', () => {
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
