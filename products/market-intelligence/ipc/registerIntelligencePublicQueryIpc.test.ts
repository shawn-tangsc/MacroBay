import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'
import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { registerIntelligencePublicQueryIpc } from './registerIntelligencePublicQueryIpc'
import { asMarketDivergenceInput } from './registerIntelligencePublicQueryIpc'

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
  it('does not register the two sentiment channels owned by the capability runtime', () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc(
      (_productId: string, method: string, handler: ProductIpcHandler) => { handlers.set(method, handler) },
      {} as JobRuntime,
      moduleUnderTest
    )
    expect(handlers.has(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)).toBe(false)
    expect(handlers.has(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)).toBe(false)
  })
})

describe('market divergence route', () => {
  const asMarketDivergenceInputForTest = asMarketDivergenceInput
  const asOf = '2026-10-30T12:00:00.000Z'

  it('accepts the bare form', () => {
    expect(asMarketDivergenceInputForTest({ asOf })).toEqual({ asOf })
  })

  it.each([
    ['an unknown field', { asOf, mode: 'auto' }],
    ['a stray field', { asOf, window: '7d' }],
    ['no asOf', { other: 1 }],
    ['a non-canonical asOf', { asOf: '2026-10-30 12:00' }]
  ])('refuses %s', (_name, payload) => {
    expect(asMarketDivergenceInputForTest(payload)).toBeUndefined()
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
