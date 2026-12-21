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

  it('drops the ETF projection from unavailable and logs the terminal state without readings', async () => {
    const query = vi.fn(async () => ({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable', etf: { state: 'unavailable' }
    }))
    const { handlers, diagnostics } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
    expect(diagnostics).toEqual([{
      asOf: AS_OF, state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    }])
  })

  it('refuses a service result still carrying the removed background-supply key', async () => {
    const query = vi.fn(async () => ({
      state: 'available', asOf: AS_OF, etf: { state: 'unavailable' },
      coreStablecoins: { ...stablecoinCore(), usdStablecoinSupplyUsd: 315 }, conclusion: 'partial'
    }))
    const { handlers } = registerWith(query)
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    })
  })

  it('passes only the compact stablecoin history rows and today’s live total through IPC', async () => {
    const expected = {
      state: 'available', asOf: AS_OF, etf: { state: 'unavailable' },
      coreStablecoins: {
        ...stablecoinCore(),
        dailyFlows: ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05']
          .map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, totalUsd: 1_000 + index }))
      },
      conclusion: 'partial'
    }
    const { handlers } = registerWith(vi.fn(async () => expected))
    const handler = handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual(expected)

    const withToday = {
      ...expected,
      coreStablecoins: { ...stablecoinCore(), todayTotalUsd: 315 }
    }
    const today = registerWith(vi.fn(async () => withToday))
    await expect(today.handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)?.({ asOf: AS_OF }))
      .resolves.toEqual(withToday)

    // 0 不是「没有」，是坏数据：整条判不可用，不许把 0 当盘中总供给放出去。
    const zero = registerWith(vi.fn(async () => ({
      ...expected, coreStablecoins: { ...stablecoinCore(), todayTotalUsd: 0 }
    })))
    await expect(zero.handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)?.({ asOf: AS_OF }))
      .resolves.toMatchObject({ state: 'unavailable' })
  })

  it.each([
    ['a safe versioned ETF result', safeEtfResult()],
    ['an ETF result with an extra provider field', { ...safeEtfResult(), providerPayload: 'secret' }],
    ['an ETF result with the wrong BTC asset', { ...safeEtfResult(), btc: { ...safeEtfResult().btc, asset: 'ETH' } }],
    ['an ETF result with a non-finite flow', {
      ...safeEtfResult(),
      btc: { ...safeEtfResult().btc, rows: [{ ...safeEtfResult().btc.rows[0], netFlowUsd: Number.NaN }] }
    }],
    ['an ETF result older than the named 48-hour policy', { ...safeEtfResult(), verifiedAt: '2026-08-04T11:59:59.999Z' }]
  ])('only passes the exact safe %s through IPC', async (_name, etf) => {
    const { handlers } = registerWith(vi.fn(async () => ({
      state: 'available', asOf: AS_OF, etf,
      coreStablecoins: stablecoinCore(), conclusion: 'partial'
    })))
    const result = await handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)?.({ asOf: AS_OF })
    if (_name === 'a safe versioned ETF result') {
      expect(result).toMatchObject({ state: 'available', etf: safeEtfResult() })
    } else {
      expect(result).toEqual({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
    }
  })

  it('passes a complete legal 30-row BTC/ETH ETF DTO within the named response budget', async () => {
    const { handlers } = registerWith(vi.fn(async () => capitalResultWithFullEtf()))
    await expect(handlers.get(`demo-product:${FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot}`)?.({ asOf: AS_OF }))
      .resolves.toMatchObject({ state: 'available', etf: { state: 'available' } })
  })
})

function stablecoinCore() {
  return {
    observedAt: '2026-08-06T10:00:00.000Z', verifiedAt: '2026-08-06T10:00:00.000Z',
    currentUsd: 310, change1dUsd: 10, change1dPercent: 3,
    change7dUsd: 10, change7dPercent: 3, change30dUsd: 30, change30dPercent: 10
  }
}

function safeEtfResult() {
  const dates = ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05']
  return {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter', windowEnd: '2026-08-05',
    verifiedAt: '2026-08-06T10:00:00.000Z',
    btc: {
      asset: 'BTC' as const,
      rows: dates.map((tradingDate, index) => ({
        tradingDate, netFlowUsd: index + 1, observedAt: '2026-08-06T10:00:00.000Z'
      }))
    },
    eth: {
      asset: 'ETH' as const,
      rows: dates.map((tradingDate, index) => ({
        tradingDate, netFlowUsd: -(index + 1), observedAt: '2026-08-06T10:00:00.000Z'
      }))
    }
  }
}

function capitalResultWithFullEtf() {
  const dates = Array.from({ length: 30 }, (_, index) =>
    new Date(Date.parse('2026-07-07T00:00:00.000Z') + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10))
  const etf = {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter', windowEnd: dates.at(-1)!,
    verifiedAt: '2026-08-06T10:00:00.000Z',
    btc: {
      asset: 'BTC' as const,
      rows: dates.map((tradingDate, index) => ({
        tradingDate, netFlowUsd: index + 1, observedAt: '2026-08-06T10:00:00.000Z'
      }))
    },
    eth: {
      asset: 'ETH' as const,
      rows: dates.map((tradingDate, index) => ({
        tradingDate, netFlowUsd: -(index + 1), observedAt: '2026-08-06T10:00:00.000Z'
      }))
    }
  }
  return {
    state: 'available' as const, asOf: AS_OF, etf,
    coreStablecoins: stablecoinCore(), conclusion: 'partial' as const
  }
}
