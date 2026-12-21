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
})
