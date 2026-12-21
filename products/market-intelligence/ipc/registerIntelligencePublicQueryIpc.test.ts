import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'
import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { registerIntelligencePublicQueryIpc } from './registerIntelligencePublicQueryIpc'

const mockPublicQueryService = {
  queryModuleSignalRead: vi.fn(async (): Promise<unknown> => ({
    state: 'available',
    signals: [
      {
        signal: {
          version: '1', moduleId: 'open-interest', ruleId: 'oi-liquidation-proxy', asset: 'btc',
          severity: 'high', observedAt: '2026-07-08T10:15:00.000Z',
          cadence: { kind: 'intraday', bucketMs: 15 * 60_000 },
          values: { dropPct: -2.7, volumeMultiple: 3.1, notionalUsd: 7.4e9 },
          dedupeKey: 'open-interest:oi-liquidation-proxy:btc:2026-07-08T10:15:00.000Z',
          readiness: 'available', triggerOwner: 'module-signal'
        },
        window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }
      }
    ],
    // One explicit state per signal: absent would mean "could not read the states".
    analysis: {
      'open-interest:oi-liquidation-proxy:btc:2026-07-08T10:15:00.000Z': { analysisOffByReader: false, analysisState: 'not-triggered' }
    },
    droppedInvalid: 1
  }))
}

/** The composition root builds the module once; the registrar receives that instance. */
const moduleUnderTest = { publicQueryService: mockPublicQueryService } as never

describe('registerIntelligencePublicQueryIpc', () => {
  it('does not register channels owned by capability runtimes', () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc(
      (_productId: string, method: string, handler: ProductIpcHandler) => { handlers.set(method, handler) },
      {} as JobRuntime,
      moduleUnderTest
    )
    expect(handlers.has(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)).toBe(false)
    expect(handlers.has(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)).toBe(false)
    expect(handlers.has(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryMarketDivergence)).toBe(false)
  })
})

describe('module signals over IPC', () => {
  it('answers the page path with the signals it can render', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc(
      (_productId: string, method: string, handler: ProductIpcHandler) => { handlers.set(method, handler) },
      {} as JobRuntime,
      moduleUnderTest
    )
    const answer = await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryModuleSignalRead)?.({ asOf: '2026-07-08T10:30:00.000Z' })
    expect(mockPublicQueryService.queryModuleSignalRead).toHaveBeenCalledWith({ asOf: '2026-07-08T10:30:00.000Z' })
    expect(answer).toMatchObject({
      state: 'available',
      droppedInvalid: 1,
      signals: [{ signal: { ruleId: 'oi-liquidation-proxy', readiness: 'available' } }],
      analysis: {
        'open-interest:oi-liquidation-proxy:btc:2026-07-08T10:15:00.000Z': { analysisState: 'not-triggered' }
      }
    })
  })

  it('asks nothing for a payload the page should not be able to send', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc(
      (_productId: string, method: string, handler: ProductIpcHandler) => { handlers.set(method, handler) },
      {} as JobRuntime,
      moduleUnderTest
    )
    mockPublicQueryService.queryModuleSignalRead.mockClear()
    const handler = handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryModuleSignalRead)!
    const invalid = { state: 'unavailable', failureCode: 'invalid-as-of' }
    expect(await handler({ asOf: '2026-07-08 10:30' })).toEqual(invalid)
    expect(await handler({ asOf: '2026-07-08T10:30:00.000Z', extra: true })).toEqual(invalid)
    expect(mockPublicQueryService.queryModuleSignalRead).not.toHaveBeenCalled()
  })
})
