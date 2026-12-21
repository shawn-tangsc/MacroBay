import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { configureSentimentRuntime } from '../analysis/fearGreedSnapshot'
import { handleGetFearGreedSnapshot, handleGetSentimentOptionsCard, setSentimentOptionsCardTimeZoneReader } from './dashboardFactTools'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => {
  configureSentimentRuntime(undefined)
  setSentimentOptionsCardTimeZoneReader(undefined)
})

describe('sentiment tool runtime binding', () => {
  it('binds fear-greed and options-card tools to the same unified read port configure resolves', async () => {
    const fear = vi.fn(async ({ asOf }: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf }))
    const card = vi.fn(async (input: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf: input.asOf }))
    configureSentimentRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([
        {
          capabilityId: 'sentiment',
          readPorts: { queryFearGreedSnapshot: fear, querySentimentOptionsCard: card }
        }
      ])
    })

    await expect(handleGetFearGreedSnapshot({ asOf: AS_OF })).resolves.toEqual({ state: 'available', asOf: AS_OF })
    await expect(handleGetSentimentOptionsCard({ asOf: AS_OF, timeZone: 'UTC' })).resolves.toMatchObject({
      state: 'available',
      timeZoneUsed: 'UTC'
    })
    expect(fear).toHaveBeenCalledWith({ asOf: AS_OF })
    expect(card).toHaveBeenCalledWith({ asOf: AS_OF, timeZone: 'UTC' })
  })

  it('clears both tool bindings when the runtime is reset', async () => {
    configureSentimentRuntime(undefined)
    await expect(handleGetFearGreedSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'fear-greed-query-unavailable'
    })
    await expect(handleGetSentimentOptionsCard({ asOf: AS_OF, timeZone: 'UTC' })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'sentiment-options-card-query-unavailable'
    })
  })
})
