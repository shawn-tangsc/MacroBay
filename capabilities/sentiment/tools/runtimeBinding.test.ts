import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { configureSentimentRuntime } from '../analysis/fearGreedSnapshot'
import { handleGetFearGreedSnapshot, handleGetSentimentOptionsCard, setSentimentOptionsCardTimeZoneReader } from './dashboardFactTools'
import { handleQuerySentimentSeries, handleQuerySentimentSnapshot } from './sentimentQueryTools'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => {
  configureSentimentRuntime(undefined)
  setSentimentOptionsCardTimeZoneReader(undefined)
})

describe('sentiment tool runtime binding', () => {
  it('binds fear-greed, options-card, timezone and sentiment query tools from unified ports', async () => {
    const fear = vi.fn(async ({ asOf }: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf }))
    const card = vi.fn(async (input: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf: input.asOf }))
    const snapshot = vi.fn(async (input: unknown) => input)
    const series = vi.fn(async (input: unknown) => input)
    configureSentimentRuntime({
      now: () => AS_OF,
      getTimeZone: () => 'Asia/Shanghai',
      readPorts: createCapabilityReadPortLookup([
        {
          capabilityId: 'sentiment',
          readPorts: { queryFearGreedSnapshot: fear, querySentimentOptionsCard: card }
        },
        {
          capabilityId: 'intelligence',
          readPorts: { querySentimentSnapshot: snapshot, querySentimentSeries: series }
        }
      ])
    })

    await expect(handleGetFearGreedSnapshot({ asOf: AS_OF })).resolves.toEqual({ state: 'available', asOf: AS_OF })
    await expect(handleGetSentimentOptionsCard({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'available',
      timeZoneUsed: 'Asia/Shanghai'
    })
    expect(fear).toHaveBeenCalledWith({ asOf: AS_OF })
    expect(card).toHaveBeenCalledWith({ asOf: AS_OF, timeZone: 'Asia/Shanghai' })
    await expect(handleQuerySentimentSnapshot({ asOf: AS_OF })).resolves.toEqual({ asOf: AS_OF })
    await expect(handleQuerySentimentSeries({ asOf: AS_OF })).resolves.toEqual({ asOf: AS_OF })
    expect(snapshot).toHaveBeenCalledWith({ asOf: AS_OF })
    expect(series).toHaveBeenCalledWith({ asOf: AS_OF })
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
    await expect(handleQuerySentimentSnapshot({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      errorCode: 'sentiment-query-unavailable'
    })
  })
})
