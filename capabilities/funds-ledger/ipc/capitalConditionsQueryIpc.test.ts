import { describe, expect, it, vi } from 'vitest'

import { registerCapitalConditionsQueryIpc } from './capitalConditionsQueryIpc'
import { FUNDS_LEDGER_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'

const AS_OF = '2026-08-06T12:00:00.000Z'
const expected = {
  state: 'available',
  asOf: AS_OF,
  etf: { state: 'unavailable' },
  coreStablecoins: {
    observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100,
    change1dUsd: 1, change1dPercent: 0.1, change7dUsd: 2, change7dPercent: 0.2,
    change30dUsd: 3, change30dPercent: 0.3
  },
  conclusion: 'partial'
}

type Handler = (payload: unknown) => unknown

function registerWith(query: () => unknown, diagnostics: unknown[] = []) {
  const handlers = new Map<string, Handler>()
  registerCapitalConditionsQueryIpc(
    'demo-product',
    (productId: string, method: string, handler: Handler) => { handlers.set(`${productId}:${method}`, handler) },
    () => ({ queryCapitalConditionsSnapshot: query as never }),
    (fields) => diagnostics.push(fields)
  )
  return { handlers, diagnostics }
}

describe('capital conditions query IPC', () => {
  it('registers the package query method and returns the exact-shaped available snapshot', async () => {
    const query = vi.fn(async () => expected)
    const { handlers } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    expect(handler).toBeTypeOf('function')
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual(expected)
    expect(query).toHaveBeenCalledWith({ asOf: AS_OF })
  })

  it('rejects extra keys and returns unavailable without calling the service', async () => {
    const query = vi.fn(async () => expected)
    const { handlers, diagnostics } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF, sourceUrl: 'https://secret.example.test' })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
    expect(query).not.toHaveBeenCalled()
    expect(diagnostics).toEqual([{ stage: 'bad-payload' }])
  })

  it('never ships extra etf keys on empty/unavailable and logs the terminal state without readings', async () => {
    const query = vi.fn(async () => ({ state: 'empty', asOf: AS_OF, etf: { state: 'unavailable' } }))
    const { handlers, diagnostics } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual({ state: 'empty', asOf: AS_OF })
    expect(diagnostics).toEqual([{ asOf: AS_OF, state: 'empty' }])
  })

  it('turns a thrown read into unavailable with a diagnostic that carries no readings', async () => {
    const query = vi.fn(async () => { throw new Error('database is locked') })
    const { handlers, diagnostics } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
    expect(diagnostics).toEqual([{ stage: 'threw', reason: 'database is locked' }])
  })
})
