import { describe, expect, it, vi } from 'vitest'

import { createDeribitOptionsClient } from './deribitOptionsClient'

const NOW_MS = Date.parse('2026-11-22T07:00:00.000Z')

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

const INSTRUMENTS = {
  jsonrpc: '2.0',
  result: [
    { instrument_name: 'BTC-19DEC26-90000-C', expiration_timestamp: 1_800_000_000_000, strike: 90000, option_type: 'call',
      contract_size: 1, settlement_period: 'month' },
    { instrument_name: 'BTC-19DEC26-80000-P', expiration_timestamp: 1_800_000_000_000, strike: 80000, option_type: 'put',
      contract_size: 1, settlement_period: 'week' }
  ]
}

const ETH_INSTRUMENTS = {
  jsonrpc: '2.0',
  result: [
    { instrument_name: 'ETH-19DEC26-3000-C', expiration_timestamp: 1_800_000_000_000, strike: 3000, option_type: 'call',
      contract_size: 1, settlement_period: 'month' }
  ]
}

const ETH_SUMMARIES = {
  jsonrpc: '2.0',
  result: [
    { instrument_name: 'ETH-19DEC26-3000-C', mark_iv: 61.2, bid_price: 0.01, ask_price: 0.02, open_interest: 40, underlying_price: 3000 }
  ]
}

const SUMMARIES = {
  jsonrpc: '2.0',
  result: [
    { instrument_name: 'BTC-19DEC26-90000-C', mark_iv: 51.7, bid_price: 0.01, ask_price: 0.02, open_interest: 12, underlying_price: 90000 },
    { instrument_name: 'BTC-19DEC26-80000-P', mark_iv: 58.4, bid_price: 0.01, ask_price: 0.03, open_interest: 7, underlying_price: 90000 }
  ]
}

/** Stubs answer by URL so the two requests cannot be confused (and the probe is countable). */
function stubFetch(responses: {
  instruments?: () => Response | Promise<Response>
  summaries?: () => Response | Promise<Response>
  ethInstruments?: () => Response | Promise<Response>
  ethSummaries?: () => Response | Promise<Response>
  index?: () => Response | Promise<Response>
}) {
  const calls: string[] = []
  const fetchImpl = vi.fn(async (url: string) => {
    calls.push(url)
    const isEth = url.includes('currency=ETH')
    if (url.includes('get_instruments')) {
      if (isEth) return responses.ethInstruments ? responses.ethInstruments() : jsonResponse(ETH_INSTRUMENTS)
      return responses.instruments ? responses.instruments() : jsonResponse(INSTRUMENTS)
    }
    if (url.includes('get_book_summary_by_currency')) {
      if (isEth) return responses.ethSummaries ? responses.ethSummaries() : jsonResponse(ETH_SUMMARIES)
      return responses.summaries ? responses.summaries() : jsonResponse(SUMMARIES)
    }
    if (url.includes('get_index_price')) return responses.index ? responses.index() : jsonResponse({ result: { index_price: 90123.4 } })
    return jsonResponse({}, 404)
  })
  return { fetchImpl, calls }
}

describe('deribit options client', () => {
  it('reads the chain from the two documented calls, mark_iv as a percentage', async () => {
    const { fetchImpl, calls } = stubFetch({})
    const client = createDeribitOptionsClient({ fetch: fetchImpl })
    const snapshot = await client.fetchChain(NOW_MS)
    expect(snapshot.state).toBe('available')
    if (snapshot.state !== 'available') return
    expect(snapshot.instruments).toHaveLength(2)
    expect(snapshot.quotes[1]?.markIv).toBe(58.4)
    expect(snapshot.observedAt).toBe(new Date(NOW_MS).toISOString())
    // 面值与档位必须从合约清单读出来：到期聚合靠这两列，缺了就数成丢弃，不许当 1 / 当月度。
    expect(snapshot.instruments[0]).toMatchObject({ contractSize: 1, settlementPeriod: 'month' })
    expect(snapshot.instruments[1]).toMatchObject({ contractSize: 1, settlementPeriod: 'week' })
    // 一轮四条 GET：BTC 两个 + ETH 两个（R46 §5）；不额外加作业、不加频率。
    expect(calls).toHaveLength(4)
    expect(calls[0]).toContain('/get_instruments?currency=BTC&kind=option&expired=false')
    expect(calls[1]).toContain('/get_book_summary_by_currency?currency=BTC&kind=option')
    expect(calls[2]).toContain('/get_instruments?currency=ETH&kind=option&expired=false')
    expect(calls[3]).toContain('/get_book_summary_by_currency?currency=ETH&kind=option')
    expect(snapshot.chains.map((chain) => chain.currency)).toEqual(['BTC', 'ETH'])
    expect(snapshot.missingCurrencies).toEqual([])
  })

  it('drops a quote whose open interest is missing instead of calling it zero', async () => {
    // `open_interest` 缺失 ≠ 0：0 是「无人持仓」这个真实的数，缺失是「不知道」。
    // 当成 0 会让到期聚合少算一截却还是 `available`——静默低估（与「面值不许硬编码 1」同一类错）。
    const summaries = {
      jsonrpc: '2.0',
      result: [
        { instrument_name: 'BTC-19DEC26-90000-C', mark_iv: 51.7, bid_price: 0.01, ask_price: 0.02, open_interest: 12, underlying_price: 90000 },
        { instrument_name: 'BTC-19DEC26-80000-P', mark_iv: 58.4, bid_price: 0.01, ask_price: 0.03, underlying_price: 90000 }
      ]
    }
    const { fetchImpl } = stubFetch({ summaries: () => jsonResponse(summaries) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot.state).toBe('available')
    if (snapshot.state !== 'available') return
    // 没有 OI 那一条不进来：聚合侧于是把它数成 `noQuote`（整档「未提供」），而不是拿一个更小的数报 available。
    expect(snapshot.chains.find((chain) => chain.currency === 'BTC')?.quotes.map((quote) => quote.instrumentName))
      .toEqual(['BTC-19DEC26-90000-C'])
  })

  it('keeps the round usable when only ETH fails: BTC skew still records, ETH is named missing', async () => {
    const { fetchImpl } = stubFetch({ ethInstruments: () => jsonResponse({}, 503) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot.state).toBe('available')
    if (snapshot.state !== 'available') return
    expect(snapshot.chains.map((chain) => chain.currency)).toEqual(['BTC'])
    expect(snapshot.missingCurrencies).toEqual(['ETH'])
  })

  it('reports an HTTP failure as an upstream error', async () => {
    const { fetchImpl } = stubFetch({ instruments: () => jsonResponse({}, 503) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'upstream-http-error' })
  })

  it('reports a refused connection (dead proxy, DNS, timeout) as connection-unavailable', async () => {
    const { fetchImpl } = stubFetch({ instruments: () => Promise.reject(new Error('ECONNREFUSED')) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'connection-unavailable' })
  })

  it('reports a body that is not JSON as a shape failure', async () => {
    const { fetchImpl } = stubFetch({ instruments: () => new Response('<html>', { status: 200 }) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'upstream-shape-invalid' })
  })

  it('reports an empty result array as a shape failure, not as an empty day', async () => {
    const { fetchImpl } = stubFetch({ instruments: () => jsonResponse({ result: [] }) })
    const snapshot = await createDeribitOptionsClient({ fetch: fetchImpl }).fetchChain(NOW_MS)
    expect(snapshot).toEqual({ state: 'unavailable', failureCode: 'upstream-shape-invalid' })
  })

  it('probes with one index-price call only', async () => {
    const { fetchImpl, calls } = stubFetch({})
    const result = await createDeribitOptionsClient({ fetch: fetchImpl }).probe()
    expect(result).toEqual({ state: 'available' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('/get_index_price?index_name=btc_usd')
  })

  it('treats a probe with no index price as a shape failure', async () => {
    const { fetchImpl } = stubFetch({ index: () => jsonResponse({ result: {} }) })
    const result = await createDeribitOptionsClient({ fetch: fetchImpl }).probe()
    expect(result).toEqual({ state: 'unavailable', failureCode: 'upstream-shape-invalid' })
  })
})