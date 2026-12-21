import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'
import { describe, expect, it, vi } from 'vitest'


import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { registerIntelligencePublicQueryIpc } from './registerIntelligencePublicQueryIpc'
import { asMarketDivergenceInput } from './registerIntelligencePublicQueryIpc'

const mockPublicQueryService = {
  queryFearGreedSnapshot: vi.fn(async (): Promise<unknown> => ({
    state: 'available', asOf: '2026-08-06T12:00:00.000Z', score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
  })),
  queryModuleSignals: vi.fn(async (): Promise<unknown> => ([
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
    },
    // A rule bug: the handler must not hand this to a chip, and must count it.
    {
      signal: { version: '1', moduleId: 'open-interest', ruleId: 'oi-liquidation-proxy', asset: null, severity: 'high' },
      window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }
    }
  ])),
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
  })),
  querySentimentOptionsCard: vi.fn(async (): Promise<unknown> => ({
    asOf: '2026-08-06T12:00:00.000Z', windowDays: 30, timeZone: 'Asia/Shanghai',
    fearGreed: { state: 'empty' },
    optionSkew: { state: 'not-connected' },
    vix: { state: 'empty' },
    dvol: { state: 'not-connected' },
    price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
  })),
}

/** The composition root builds the module once; the registrar receives that instance. */
const moduleUnderTest = { publicQueryService: mockPublicQueryService } as never

describe('registerIntelligencePublicQueryIpc', () => {
  it('keeps a not-connected skew half instead of collapsing the card into unreadable', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)

    // 源还没接入（readiness planned/pending）是第三种「没有读数」，不是坏数据：这一支漏在校验里，
    // 整卡会被回退成两段 unavailable，读者在真机上看到的就是「读取失败」。
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)?.({
      asOf: '2026-08-06T12:00:00.000Z', timeZone: 'Asia/Shanghai', windowDays: 30
    })).resolves.toEqual({
      asOf: '2026-08-06T12:00:00.000Z', windowDays: 30, timeZone: 'Asia/Shanghai',
      fearGreed: { state: 'empty' },
      optionSkew: { state: 'not-connected' },
      vix: { state: 'empty' },
      dvol: { state: 'not-connected' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    })
  })

  it('keeps an unreadable skew store on the skew half only', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    // 存储读不出来是这一支第一次在生产里可达（`readOptionSkew` 抛错）。校验层若只认
    // `not-connected`，整卡会被回退成两段 unavailable，恐惧贪婪那半也被牵连。
    const payload = {
      asOf: '2026-08-06T12:00:00.000Z', windowDays: 30, timeZone: 'Asia/Shanghai',
      fearGreed: {
        state: 'available', score: 22, bucket: 'extreme-fear',
        observedAt: '2026-08-06T10:00:00.000Z', latestDay: '2026-08-06',
        daysAgo: 0, stale: false, seriesStart: '2026-08-06',
        points: [{ day: '2026-08-06', observedAt: '2026-08-06T10:00:00.000Z', score: 22, bucket: 'extreme-fear' }]
      },
      optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
      vix: { state: 'empty' },
      dvol: { state: 'not-connected' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    }
    registerIntelligencePublicQueryIpc(
      (_productId, method, handler) => handlers.set(method, handler),
      {} as JobRuntime,
      { publicQueryService: { ...mockPublicQueryService, querySentimentOptionsCard: vi.fn(async () => payload) } } as never
    )

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)?.({
      asOf: '2026-08-06T12:00:00.000Z', timeZone: 'Asia/Shanghai', windowDays: 30
    })).resolves.toEqual(payload)
  })

  it('carries the two DVOL legs through, and refuses a day that disagrees with its own time', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    const card = {
      asOf: '2026-08-06T12:00:00.000Z', windowDays: 30, timeZone: 'Asia/Shanghai',
      fearGreed: { state: 'empty' },
      optionSkew: { state: 'not-connected' },
      vix: { state: 'empty' },
      dvol: {
        state: 'connected',
        btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-08-06T06:32:59.159Z', day: '2026-08-06', unit: 'index', stale: false },
        eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-08-06T06:32:59.159Z', day: '2026-08-06', unit: 'index', stale: true }
      },
      price: { state: 'empty' }
    }
    registerIntelligencePublicQueryIpc(
      (_productId, method, handler) => handlers.set(method, handler),
      {} as JobRuntime,
      { publicQueryService: { ...mockPublicQueryService, querySentimentOptionsCard: vi.fn(async () => card) } } as never
    )
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)?.({
      asOf: '2026-08-06T12:00:00.000Z', timeZone: 'Asia/Shanghai', windowDays: 30
    })).resolves.toEqual(card)

    // 日标签与采集时刻不同一天 = 形状不对：整卡回退，不在渲染层猜是哪条对。
    const drifted = { ...card, dvol: { ...card.dvol, eth: { ...card.dvol.eth, day: '2026-08-05' } } }
    registerIntelligencePublicQueryIpc(
      (_productId, method, handler) => handlers.set(method, handler),
      {} as JobRuntime,
      { publicQueryService: { ...mockPublicQueryService, querySentimentOptionsCard: vi.fn(async () => drifted) } } as never
    )
    const resolved = await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard)?.({
      asOf: '2026-08-06T12:00:00.000Z', timeZone: 'Asia/Shanghai', windowDays: 30
    }) as Record<string, unknown>
    expect((resolved.dvol as { state?: string }).state).toBe('not-connected')
  })

  it('reconstructs only a valid fixed Fear & Greed snapshot result', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)?.({
      asOf: '2026-08-06T12:00:00.000Z'
    })).resolves.toEqual({
      state: 'available', asOf: '2026-08-06T12:00:00.000Z', score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
    })
    expect(mockPublicQueryService.queryFearGreedSnapshot).toHaveBeenCalledWith({ asOf: '2026-08-06T12:00:00.000Z' })
  })

  it.each([
    [{}, 'invalid input'],
    [{ asOf: '2026-08-06T12:00:00.000Z', sourceUrl: 'https://secret.example.test' }, 'input extension'],
    [{ asOf: '2026-08-06T12:00:00.000Z' }, 'invalid service result']
  ])('returns exact redacted unavailable for %s', async (payload, _name) => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryFearGreedSnapshot.mockResolvedValueOnce({ state: 'available', asOf: '2026-08-06T12:00:00.000Z', score: 22, bucket: 'fear', observedAt: '2026-08-06T10:00:00.000Z', sourceUrl: 'https://secret.example.test' })

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)?.(payload)).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
  })

  it.each([
    ['a getPrototypeOf trap', new Proxy({}, { getPrototypeOf: () => { throw new Error('secret') } })],
    ['an ownKeys trap', new Proxy({}, { ownKeys: () => { throw new Error('secret') } })],
    ['a descriptor trap', new Proxy({ asOf: '2026-08-06T12:00:00.000Z' }, { getOwnPropertyDescriptor: () => { throw new Error('secret') } })],
    ['a getter trap', new Proxy({ asOf: '2026-08-06T12:00:00.000Z' }, { get: () => { throw new Error('secret') } })],
    ['an accessor payload', Object.defineProperty({}, 'asOf', { enumerable: true, get: () => '2026-08-06T12:00:00.000Z' })],
    ['a symbol-bearing payload', { asOf: '2026-08-06T12:00:00.000Z', [Symbol('secret')]: true }]
  ])('fails closed for %s without calling the service', async (_name, payload) => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryFearGreedSnapshot.mockClear()

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)?.(payload)).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
    expect(mockPublicQueryService.queryFearGreedSnapshot).not.toHaveBeenCalled()
  })

  it.each([
    ['an accessor result', Object.defineProperty({}, 'state', { enumerable: true, get: () => { throw new Error('secret') } })],
    ['a symbol-bearing result', { state: 'unavailable', failureCode: 'fear-greed-query-unavailable', [Symbol('secret')]: true }],
    ['an ownKeys-trapping result', new Proxy({}, { ownKeys: () => { throw new Error('secret') } })],
    ['a descriptor-trapping result', new Proxy({ state: 'unavailable' }, { getOwnPropertyDescriptor: () => { throw new Error('secret') } })],
    ['a getter-trapping result', new Proxy({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, { get: () => { throw new Error('secret') } })]
  ])('fails closed for %s without exposing a reflection failure', async (_name, result) => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryFearGreedSnapshot.mockResolvedValueOnce(result)

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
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
