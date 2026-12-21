import { describe, expect, it } from 'vitest'

import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { registerFundingRateHistoryQueryIpc, registerOpenInterestHistoryQueryIpc } from './fundingQueryIpc'

const PRODUCT_ID = 'test-product'
const AS_OF = '2026-08-06T12:00:00.000Z'

function harness(service: FundingDomainQueryService) {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
  const register = (_productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
    handlers.set(method, handler)
  }
  registerFundingRateHistoryQueryIpc(PRODUCT_ID, register as never, () => service)
  registerOpenInterestHistoryQueryIpc(PRODUCT_ID, register as never, () => service)
  return handlers
}

function serviceOf(overrides: Partial<FundingDomainQueryService>): FundingDomainQueryService {
  return {
    queryFundingRateHistory: async () => ({ state: 'empty', asOf: AS_OF }),
    queryOpenInterestHistory: async () => ({ state: 'empty', asOf: AS_OF, window: '24h' }),
    hasFuturesCrowding: () => false,
    queryFuturesCrowdingSnapshot: async () => ({ state: 'unavailable' }),
    ...overrides
  }
}

describe('funding / open-interest IPC DTO validation', () => {
  it('passes only the safe funding-rate history DTO through IPC', async () => {
    const calls: unknown[] = []
    const handlers = harness(serviceOf({
      queryFundingRateHistory: async (input) => {
        calls.push(input)
        return {
          state: 'available',
          asOf: AS_OF,
          btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
          eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }]
        }
      }
    }))

    await expect(handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'available',
      asOf: AS_OF,
      btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
      eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }]
    })
    expect(calls).toEqual([{ asOf: AS_OF }])
  })

  it('carries the day closes through IPC when they are asked for, and refuses a padded series', async () => {
    const series = { unit: 'utc-day' as const, samples: 2, points: [{ day: '2026-08-04', close: 0.01 }, { day: '2026-08-05', close: 0.02 }] }
    const withCloses = {
      state: 'available' as const,
      asOf: AS_OF,
      btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
      eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }],
      dailyCloses: { btc: series, eth: series }
    }
    let response: unknown = withCloses
    const calls: unknown[] = []
    const handlers = harness(serviceOf({
      queryFundingRateHistory: async (input) => {
        calls.push(input)
        return response as never
      }
    }))
    const call = handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory)!

    await expect(call({ asOf: AS_OF, includeDailyCloses: true })).resolves.toEqual(withCloses)
    expect(calls).toEqual([{ asOf: AS_OF, includeDailyCloses: true }])

    // 样本数与点数对不上 = 补齐过的序列：整条拒绝，不许把一段编出来的历史交给分位。
    response = { ...withCloses, dailyCloses: { btc: { ...series, samples: 3 }, eth: series } }
    await expect(call({ asOf: AS_OF, includeDailyCloses: true }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })

    // 只有一边有日收盘同样拒绝：另一边会拿更短的历史排同一个名次。
    response = { ...withCloses, dailyCloses: { btc: series } }
    await expect(call({ asOf: AS_OF, includeDailyCloses: true }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
  })

  it('refuses an unknown input key on the day-close request', async () => {
    let fundingCalls = 0
    let openInterestCalls = 0
    const handlers = harness(serviceOf({
      queryFundingRateHistory: async () => {
        fundingCalls += 1
        return { state: 'empty', asOf: AS_OF }
      },
      queryOpenInterestHistory: async () => {
        openInterestCalls += 1
        return { state: 'empty', asOf: AS_OF, window: '24h' }
      }
    }))

    await expect(handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({
      asOf: AS_OF, includeDailyCloses: true, extra: 1
    })).resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
    await expect(handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryOpenInterestHistory)?.({
      asOf: AS_OF, window: '7d', extra: 1
    })).resolves.toEqual({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' })
    expect(fundingCalls).toBe(0)
    expect(openInterestCalls).toBe(0)
  })
})
