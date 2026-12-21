import { afterEach, describe, expect, it, vi } from 'vitest'

import { divergenceUnavailable } from '../contracts/marketDivergence'
import { configureMarketWatchAnalysisPorts } from '../analysis/marketStateSnapshot'
import { handleGetMarketDivergence } from './marketDivergenceTool'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => configureMarketWatchAnalysisPorts(undefined))

describe('market-watch tool runtime binding', () => {
  it('binds the divergence tool to the same read port configure injects', async () => {
    const queryMarketDivergence = vi.fn(async () => divergenceUnavailable('all-legs-missing'))
    configureMarketWatchAnalysisPorts({
      now: () => AS_OF,
      idFactory: () => 'mi-es-1',
      schemaVersion: 1,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryCrossAssetSnapshot: async () => undefined,
        queryMacroMarketSnapshot: () => undefined,
        queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }),
        queryMarketDivergence
      }
    })

    await expect(handleGetMarketDivergence({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'market-divergence-query-unavailable',
      reason: 'all-legs-missing'
    })
    expect(queryMarketDivergence).toHaveBeenCalledWith({ asOf: AS_OF })
  })

  it('clears the tool binding when the legacy runtime is reset', async () => {
    configureMarketWatchAnalysisPorts(undefined)
    const result = await handleGetMarketDivergence({ asOf: AS_OF }) as Record<string, unknown>
    expect(result).toMatchObject({
      state: 'unavailable',
      failureCode: 'market-divergence-query-unavailable',
      asOf: AS_OF
    })
    expect(result.reason).toBeUndefined()
  })
})
