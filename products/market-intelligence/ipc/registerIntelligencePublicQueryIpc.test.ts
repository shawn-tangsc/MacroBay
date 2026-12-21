import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'
import { describe, expect, it, vi } from 'vitest'


import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { MARKET_INTELLIGENCE_QUERY_TYPES } from '@capabilities/intelligence/browser'
import { registerIntelligencePublicQueryIpc } from './registerIntelligencePublicQueryIpc'
import { setModulePlatformHooks } from '../service/intelligence/intelligenceModuleEnvironment'
import { asMarketDivergenceInput } from './registerIntelligencePublicQueryIpc'

const mockPublicQueryService = {
  querySentimentSnapshot: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSnapshot })),
  querySentimentSeries: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSeries })),
  queryRelatedEvents: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.relatedEvents })),
  queryImpactTimeline: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.impactTimeline })),
  getSourceHealth: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sourceHealth })),
  getEvidenceExcerpt: vi.fn(async () => ({ queryType: MARKET_INTELLIGENCE_QUERY_TYPES.evidenceExcerpt })),
  queryFearGreedSnapshot: vi.fn(async (): Promise<unknown> => ({
    state: 'available', asOf: '2026-08-06T12:00:00.000Z', score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
  })),
  queryFundingRateHistory: vi.fn(async (): Promise<unknown> => ({
    state: 'available', asOf: '2026-08-06T12:00:00.000Z',
    btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
    eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }]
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
  queryCapitalConditionsSnapshot: vi.fn(async (): Promise<unknown> => ({
    state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' },
    coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 }, conclusion: 'partial'
  }))
}

/** The composition root builds the module once; the registrar receives that instance. */
const moduleUnderTest = { publicQueryService: mockPublicQueryService } as never

describe('registerIntelligencePublicQueryIpc', () => {
  it('registers public query IPC methods that delegate to publicQueryService', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    const register = (_productId: string, method: string, handler: ProductIpcHandler) => {
      handlers.set(method, handler)
    }

    registerIntelligencePublicQueryIpc(register, {} as JobRuntime, moduleUnderTest)

    await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentSnapshot)?.({
      asOf: '2026-07-08T10:00:00.000Z',
      scope: { symbol: 'BTCUSDT' }
    })
    await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.getSourceHealth)?.({
      asOf: '2026-07-08T10:00:00.000Z'
    })
    await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.getEvidenceExcerpt)?.({
      asOf: '2026-07-08T10:00:00.000Z',
      itemId: 'item-1'
    })

    expect(mockPublicQueryService.querySentimentSnapshot).toHaveBeenCalledWith({
      asOf: '2026-07-08T10:00:00.000Z',
      scope: { symbol: 'BTCUSDT' }
    })
    expect(mockPublicQueryService.getSourceHealth).toHaveBeenCalledWith({
      asOf: '2026-07-08T10:00:00.000Z'
    })
    expect(mockPublicQueryService.getEvidenceExcerpt).toHaveBeenCalledWith({
      asOf: '2026-07-08T10:00:00.000Z',
      itemId: 'item-1'
    })
  })

  it('rejects time-bound queries without asOf', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    const register = (_productId: string, method: string, handler: ProductIpcHandler) => {
      handlers.set(method, handler)
    }

    registerIntelligencePublicQueryIpc(register, {} as JobRuntime, moduleUnderTest)

    await expect(
      handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryRelatedEvents)?.({ scope: { symbol: 'BTCUSDT' } })
    ).rejects.toThrow('asOf is required.')
  })

  it('rejects evidence excerpt queries without evidence identity', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    const register = (_productId: string, method: string, handler: ProductIpcHandler) => {
      handlers.set(method, handler)
    }

    registerIntelligencePublicQueryIpc(register, {} as JobRuntime, moduleUnderTest)

    await expect(
      handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.getEvidenceExcerpt)?.({
        asOf: '2026-07-08T10:00:00.000Z'
      })
    ).rejects.toThrow('evidenceRefId, itemId, impactId, or clusterId is required.')
  })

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
  it('passes only the safe funding-rate history DTO through IPC', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({
      asOf: '2026-08-06T12:00:00.000Z'
    })).resolves.toEqual({
      state: 'available',
      asOf: '2026-08-06T12:00:00.000Z',
      btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
      eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }]
    })
    expect(mockPublicQueryService.queryFundingRateHistory).toHaveBeenCalledWith({ asOf: '2026-08-06T12:00:00.000Z' })
  })

  it('carries the day closes through IPC when they are asked for, and refuses a padded series', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    const asOf = '2026-08-06T12:00:00.000Z'
    const series = { unit: 'utc-day' as const, samples: 2, points: [{ day: '2026-08-04', close: 0.01 }, { day: '2026-08-05', close: 0.02 }] }
    const withCloses = {
      state: 'available', asOf,
      btc: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: 0.01 }],
      eth: [{ observedAt: '2026-08-05T00:00:00.000Z', ratePercent: -0.02 }],
      dailyCloses: { btc: series, eth: series }
    }
    mockPublicQueryService.queryFundingRateHistory.mockResolvedValueOnce(withCloses)
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({ asOf, includeDailyCloses: true }))
      .resolves.toEqual(withCloses)
    expect(mockPublicQueryService.queryFundingRateHistory).toHaveBeenCalledWith({ asOf, includeDailyCloses: true })

    // 样本数与点数对不上 = 补齐过的序列：整条拒绝，不许把一段编出来的历史交给分位。
    mockPublicQueryService.queryFundingRateHistory.mockResolvedValueOnce({ ...withCloses, dailyCloses: { btc: { ...series, samples: 3 }, eth: series } })
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({ asOf, includeDailyCloses: true }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })

    // 只有一边有日收盘同样拒绝：另一边会拿更短的历史排同一个名次。
    mockPublicQueryService.queryFundingRateHistory.mockResolvedValueOnce({ ...withCloses, dailyCloses: { btc: series } })
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({ asOf, includeDailyCloses: true }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
  })

  it('refuses an unknown input key on the day-close request', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory)?.({
      asOf: '2026-08-06T12:00:00.000Z', includeDailyCloses: true, extra: 1
    })).resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryOpenInterestHistory)?.({
      asOf: '2026-08-06T12:00:00.000Z', window: '7d', extra: 1
    })).resolves.toEqual({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' })
  })

  it('reconstructs a capital snapshot and rejects an extended input before service invocation', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    const expected = {
      state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' },
      coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 }, conclusion: 'partial'
    }
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce(expected)

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: expected.asOf })).resolves.toEqual(expected)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockClear()
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: expected.asOf, sourceUrl: 'https://secret.example.test' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
    expect(mockPublicQueryService.queryCapitalConditionsSnapshot).not.toHaveBeenCalled()
  })

  it('writes one diagnostic line when the capital read is not available', async () => {
    // 2026-12-14 真机：整卡「暂时读不到」而库里数据健康，链上没有任何一行说明是哪一层拒的。
    // 这行诊断只记判定的事实（asOf / 终态 / 原因码），不带读数正文、不带密钥。
    const log = vi.fn()
    setModulePlatformHooks({ log } as never)
    try {
      const handlers = new Map<string, ProductIpcHandler>()
      registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
      mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({
        state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
      })

      await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' })

      expect(log).toHaveBeenCalledWith('warn', 'MI_CAPITAL_READ_UNAVAILABLE', {
        asOf: '2026-08-06T12:00:00.000Z', state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
      })
    } finally {
      setModulePlatformHooks(undefined)
    }
  })

  it('keeps an empty result empty even when it carries the ETF projection', async () => {
    // 服务层从 2026-12-13 起会在 empty/unavailable 上带一个 etf（稳定币没答上时 ETF 照样有）。
    // 这条 IPC 的输出形状不许跟着变：渲染层客户端与卡片模型各有一份「键必须正好这几个」的白名单，
    // 多一个键就把 empty 判成「读不到」——2026-12-14 用户看到的整卡读不到就是这个形状。
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({
      state: 'empty', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' }
    })

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' }))
      .resolves.toEqual({ state: 'empty', asOf: '2026-08-06T12:00:00.000Z' })
  })

  it('drops the ETF projection from an unavailable result instead of widening the wire shape', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable', etf: { state: 'unavailable' }
    })

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
  })

  it('refuses a service result still carrying the removed background-supply key', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({
      state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' },
      coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 },
      usdStablecoinSupplyUsd: 315, conclusion: 'partial'
    })

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
  })

  it('passes only the compact stablecoin history rows through IPC', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    const expected = {
      state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' },
      coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10, dailyFlows: ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05'].map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, totalUsd: 1_000 + index })) }, conclusion: 'partial'
    }
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce(expected)
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: expected.asOf })).resolves.toEqual(expected)
  })

  /**
   * 盘中总供给要能过 IPC：这条路由的形状守卫按「键的个数 + 白名单」判，加一个合法键却忘了放行，
   * 整条资金面查询会变成不可用（跨资产线踩过同一个坑）。
   */
  it('passes today’s live total through IPC, and rejects a non-positive one', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    const core = { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 }
    const expected = { state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf: { state: 'unavailable' }, coreStablecoins: { ...core, todayTotalUsd: 315 }, conclusion: 'partial' as const }
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce(expected)
    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: expected.asOf })).resolves.toEqual(expected)

    // 0 不是「没有」，是坏数据：整条判不可用，不许把 0 当盘中总供给放出去。
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({ ...expected, coreStablecoins: { ...core, todayTotalUsd: 0 } } as never)
    const rejected = await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: expected.asOf })
    expect(rejected).toMatchObject({ state: 'unavailable' })
  })

  it.each([
    ['a safe versioned ETF result', safeEtfResult()],
    ['an ETF result with an extra provider field', { ...safeEtfResult(), providerPayload: 'secret' }],
    ['an ETF result with the wrong BTC asset', { ...safeEtfResult(), btc: { ...safeEtfResult().btc, asset: 'ETH' } }],
    ['an ETF result with a non-finite flow', { ...safeEtfResult(), btc: { ...safeEtfResult().btc, rows: [{ ...safeEtfResult().btc.rows[0], netFlowUsd: Number.NaN }] } }],
    ['an ETF result older than the named 48-hour policy', { ...safeEtfResult(), verifiedAt: '2026-08-04T11:59:59.999Z' }]
  ])('only passes the exact safe %s through IPC', async (_name, etf) => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce({
      state: 'available', asOf: '2026-08-06T12:00:00.000Z', etf,
      coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 }, conclusion: 'partial'
    })

    const result = await handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' })
    if (_name === 'a safe versioned ETF result') {
      expect(result).toMatchObject({ state: 'available', etf: safeEtfResult() })
    } else {
      expect(result).toEqual({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
    }
  })

  it('passes a complete legal 30-row BTC/ETH ETF DTO through IPC within the named response budget', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    registerIntelligencePublicQueryIpc((_productId, method, handler) => handlers.set(method, handler), {} as JobRuntime, moduleUnderTest)
    mockPublicQueryService.queryCapitalConditionsSnapshot.mockResolvedValueOnce(capitalResultWithFullEtf())

    await expect(handlers.get(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot)?.({ asOf: '2026-08-06T12:00:00.000Z' })).resolves.toMatchObject({ state: 'available', etf: { state: 'available' } })
  })
})

function safeEtfResult() {
  return {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter', windowEnd: '2026-08-05', verifiedAt: '2026-08-06T10:00:00.000Z',
    btc: { asset: 'BTC' as const, rows: ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05'].map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, observedAt: '2026-08-06T10:00:00.000Z' })) },
    eth: { asset: 'ETH' as const, rows: ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05'].map((tradingDate, index) => ({ tradingDate, netFlowUsd: -(index + 1), observedAt: '2026-08-06T10:00:00.000Z' })) }
  }
}

function capitalResultWithFullEtf() {
  const dates = Array.from({ length: 30 }, (_, index) => new Date(Date.parse('2026-07-07T00:00:00.000Z') + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10))
  const etf = {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter', windowEnd: dates.at(-1)!, verifiedAt: '2026-08-06T10:00:00.000Z',
    btc: { asset: 'BTC' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, observedAt: '2026-08-06T10:00:00.000Z' })) },
    eth: { asset: 'ETH' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: -(index + 1), observedAt: '2026-08-06T10:00:00.000Z' })) }
  }
  return {
    state: 'available' as const, asOf: '2026-08-06T12:00:00.000Z', etf,
    coreStablecoins: { observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z', currentUsd: 310, change1dUsd: 10, change1dPercent: 3, change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10 }, conclusion: 'partial' as const
  }
}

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
