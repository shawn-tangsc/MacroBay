import { describe, expect, it, vi } from 'vitest'

import { SENTIMENT_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { registerSentimentQueryIpc } from './sentimentQueryIpc'

const AS_OF = '2026-08-06T12:00:00.000Z'
type Handler = (payload: unknown) => unknown

function registerWith(query: { fearGreed?: () => unknown; optionsCard?: () => unknown }) {
  const handlers = new Map<string, Handler>()
  registerSentimentQueryIpc(
    'demo-product',
    (productId: string, method: string, handler: Handler) => { handlers.set(`${productId}:${method}`, handler) },
    () => ({
      queryFearGreedSnapshot: (query.fearGreed ?? (async () => ({ state: 'empty', asOf: AS_OF }))) as never,
      querySentimentOptionsCard: (query.optionsCard ?? (async () => ({}))) as never
    })
  )
  return handlers
}

describe('sentiment query IPC', () => {
  it('registers both read methods on the capability channel names and returns the validated fear-greed result', async () => {
    const handlers = registerWith({
      fearGreed: async () => ({
        state: 'available', asOf: AS_OF, score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
      })
    })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)
    expect(handler).toBeTypeOf('function')
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'available', asOf: AS_OF, score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
    })
    expect(handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)).toBeTypeOf('function')
  })

  it('rejects extra keys or a malformed clock without calling the service', async () => {
    const fearGreed = vi.fn(async () => ({ state: 'empty', asOf: AS_OF }))
    const handlers = registerWith({ fearGreed })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)
    await expect(handler?.({ asOf: AS_OF, extra: 1 })).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
    await expect(handler?.({ asOf: '2026-08-06T12:00:00Z' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'fear-greed-query-unavailable'
    })
    expect(fearGreed).not.toHaveBeenCalled()
  })

  it('sanitizes the options card answer and falls back to unavailable on a thrown read', async () => {
    const unavailableCard = {
      asOf: AS_OF, windowDays: 30, timeZone: 'UTC',
      fearGreed: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' },
      optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
      vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
      dvol: { state: 'not-connected' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    }
    const handlers = registerWith({ optionsCard: async () => { throw new Error('boom') } })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)
    await expect(handler?.({ asOf: AS_OF, timeZone: 'UTC', windowDays: 30 })).resolves.toEqual(unavailableCard)
    await expect(handler?.({ asOf: AS_OF, timeZone: 'Mars/Olympus', windowDays: 30 })).resolves.toEqual({
      ...unavailableCard, timeZone: 'Mars/Olympus'
    })
  })

  it('keeps a not-connected skew half instead of collapsing the card into unreadable', async () => {
    const handlers = registerWith({
      optionsCard: async () => ({
        asOf: AS_OF, windowDays: 30, timeZone: 'Asia/Shanghai',
        fearGreed: { state: 'empty' },
        optionSkew: { state: 'not-connected' },
        vix: { state: 'empty' },
        dvol: { state: 'not-connected' },
        price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
      })
    })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)
    await expect(handler?.({ asOf: AS_OF, timeZone: 'Asia/Shanghai', windowDays: 30 })).resolves.toEqual({
      asOf: AS_OF, windowDays: 30, timeZone: 'Asia/Shanghai',
      fearGreed: { state: 'empty' },
      optionSkew: { state: 'not-connected' },
      vix: { state: 'empty' },
      dvol: { state: 'not-connected' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    })
  })

  it('keeps an unreadable skew store on the skew half only', async () => {
    const payload = {
      asOf: AS_OF, windowDays: 30, timeZone: 'Asia/Shanghai',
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
    const handlers = registerWith({ optionsCard: async () => payload })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)
    await expect(handler?.({ asOf: AS_OF, timeZone: 'Asia/Shanghai', windowDays: 30 })).resolves.toEqual(payload)
  })

  it('carries the two DVOL legs through, and refuses a day that disagrees with its own time', async () => {
    const card = {
      asOf: AS_OF, windowDays: 30, timeZone: 'Asia/Shanghai',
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
    const handlers = registerWith({ optionsCard: async () => card })
    const handler = handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)
    await expect(handler?.({ asOf: AS_OF, timeZone: 'Asia/Shanghai', windowDays: 30 })).resolves.toEqual(card)

    const drifted = { ...card, dvol: { ...card.dvol, eth: { ...card.dvol.eth, day: '2026-08-05' } } }
    const driftedHandlers = registerWith({ optionsCard: async () => drifted })
    const resolved = await driftedHandlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard}`)?.({
      asOf: AS_OF, timeZone: 'Asia/Shanghai', windowDays: 30
    }) as Record<string, unknown>
    expect((resolved.dvol as { state?: string }).state).toBe('not-connected')
  })

  it('reconstructs only a valid fixed Fear & Greed snapshot result', async () => {
    const fearGreed = vi.fn(async () => ({
      state: 'available', asOf: AS_OF, score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
    }))
    const handlers = registerWith({ fearGreed })
    await expect(handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)?.({ asOf: AS_OF }))
      .resolves.toEqual({
        state: 'available', asOf: AS_OF, score: 22, bucket: 'extreme-fear', observedAt: '2026-08-06T10:00:00.000Z'
      })
    expect(fearGreed).toHaveBeenCalledWith({ asOf: AS_OF })
  })

  it.each([
    [{}, 'invalid input'],
    [{ asOf: AS_OF, sourceUrl: 'https://secret.example.test' }, 'input extension'],
    [{ asOf: AS_OF }, 'invalid service result']
  ])('returns exact redacted unavailable for %s', async (payload, _name) => {
    const handlers = registerWith({
      fearGreed: async () => ({
        state: 'available', asOf: AS_OF, score: 22, bucket: 'fear', observedAt: '2026-08-06T10:00:00.000Z',
        sourceUrl: 'https://secret.example.test'
      })
    })
    await expect(handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)?.(payload))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' })
  })

  it.each([
    ['a getPrototypeOf trap', new Proxy({}, { getPrototypeOf: () => { throw new Error('secret') } })],
    ['an ownKeys trap', new Proxy({}, { ownKeys: () => { throw new Error('secret') } })],
    ['a descriptor trap', new Proxy({ asOf: AS_OF }, { getOwnPropertyDescriptor: () => { throw new Error('secret') } })],
    ['a getter trap', new Proxy({ asOf: AS_OF }, { get: () => { throw new Error('secret') } })],
    ['an accessor payload', Object.defineProperty({}, 'asOf', { enumerable: true, get: () => AS_OF })],
    ['a symbol-bearing payload', { asOf: AS_OF, [Symbol('secret')]: true }]
  ])('fails closed for %s without calling the service', async (_name, payload) => {
    const fearGreed = vi.fn(async () => ({ state: 'empty', asOf: AS_OF }))
    const handlers = registerWith({ fearGreed })
    await expect(handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)?.(payload))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' })
    expect(fearGreed).not.toHaveBeenCalled()
  })

  it.each([
    ['an accessor result', Object.defineProperty({}, 'state', { enumerable: true, get: () => { throw new Error('secret') } })],
    ['a symbol-bearing result', { state: 'unavailable', failureCode: 'fear-greed-query-unavailable', [Symbol('secret')]: true }],
    ['an ownKeys-trapping result', new Proxy({}, { ownKeys: () => { throw new Error('secret') } })],
    ['a descriptor-trapping result', new Proxy({ state: 'unavailable' }, { getOwnPropertyDescriptor: () => { throw new Error('secret') } })],
    ['a getter-trapping result', new Proxy({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, { get: () => { throw new Error('secret') } })]
  ])('fails closed for %s without exposing a reflection failure', async (_name, result) => {
    const handlers = registerWith({ fearGreed: async () => result })
    await expect(handlers.get(`demo-product:${SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot}`)?.({ asOf: AS_OF }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' })
  })
})
