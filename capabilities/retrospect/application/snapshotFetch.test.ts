import { describe, expect, it } from 'vitest'

import { binanceExchangeDefinition } from '../sources/exchanges/binance'
import { okxExchangeDefinition } from '../sources/exchanges/okx'
import { fetchAccountSnapshot } from './snapshotFetch'

function fakeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response
}

type Route = (url: URL) => Response

function recordingFetch(routes: Readonly<Record<string, Route>>): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    calls.push(url.pathname)
    if (url.pathname === '/api/v3/exchangeInfo') {
      return fakeResponse({ symbols: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', status: 'TRADING' }] })
    }
    if (url.pathname === '/fapi/v1/exchangeInfo') {
      return fakeResponse({ symbols: [{ symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT', marginAsset: 'USDT', contractSize: '1', status: 'TRADING' }] })
    }
    if (url.pathname === '/api/v5/public/instruments') {
      const instType = url.searchParams.get('instType')
      return instType === 'SPOT'
        ? fakeResponse({ code: '0', data: [{ instId: 'BTC-USDT', baseCcy: 'BTC', quoteCcy: 'USDT' }] })
        : fakeResponse({ code: '0', data: [{ instId: 'ETH-USDT-SWAP', ctVal: '0.1', ctMult: '1', ctValCcy: 'ETH', settleCcy: 'USDT', baseCcy: '', quoteCcy: '' }] })
    }
    const route = routes[url.pathname]
    if (route === undefined) throw new Error(`unexpected request ${url.pathname}`)
    return route(url)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const NOW = '2026-12-23T02:00:00.000Z'

function binanceRoutes(overrides: Readonly<Record<string, Route>> = {}): Readonly<Record<string, Route>> {
  return {
    '/api/v3/account': () => fakeResponse({ balances: [{ asset: 'BTC', free: '0.2', locked: '0.04542' }] }),
    '/fapi/v2/account': () => fakeResponse({
      totalMarginBalance: '6284.73', totalUnrealizedProfit: '58.87',
      positions: [{ symbol: 'ETHUSDT', positionAmt: '-1.5', positionSide: 'BOTH', notional: '-4650', markPrice: '3100', marginAsset: 'USDT' }]
    }),
    '/fapi/v3/positionRisk': () => fakeResponse([{
      symbol: 'ETHUSDT', positionSide: 'BOTH', markPrice: '3100', liquidationPrice: '3200',
      marginAsset: 'USDT', notional: '-4650', entryPrice: '3000', unrealizedProfit: '-150', leverage: '10'
    }]),
    '/dapi/v1/positionRisk': () => fakeResponse([]),
    ...overrides
  }
}

function okxRoutes(overrides: Readonly<Record<string, Route>> = {}): Readonly<Record<string, Route>> {
  return {
    '/api/v5/account/balance': () => fakeResponse({
      code: '0',
      data: [{
        totalEq: '3284.17',
        details: [
          { ccy: 'BTC', cashBal: '0.1432', availBal: '0.1432', frozenBal: '0', eq: '0.1432' },
          { ccy: 'USDT', cashBal: '3284.17', availBal: '3200', frozenBal: '84.17', eq: '3284.17', upl: '24.97' }
        ]
      }]
    }),
    '/api/v5/asset/balances': () => fakeResponse({ code: '0', data: [{ ccy: 'BTC', bal: '0.04', availBal: '0.04', frozenBal: '0' }] }),
    '/api/v5/account/positions': () => fakeResponse({
      code: '0',
      data: [{ instId: 'ETH-USDT-SWAP', pos: '15', posSide: 'long', markPx: '3100', notionalUsd: '4650', upl: '150', imr: '310', lever: '10' }]
    }),
    ...overrides
  }
}

describe('账户快照拉取（B2-2）', () => {
  it('币安：先取两份元数据再取现货+合约账户，快照落 complete；摘要与持仓归一', async () => {
    const { fetchImpl, calls } = recordingFetch(binanceRoutes())
    const snapshot = await fetchAccountSnapshot({
      definition: binanceExchangeDefinition,
      connectionId: 'binance-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret' },
      fetchImpl,
      now: () => NOW
    })
    expect(calls).toEqual([
      '/api/v3/exchangeInfo', '/fapi/v1/exchangeInfo', '/api/v3/account', '/fapi/v2/account',
      '/fapi/v3/positionRisk', '/dapi/v1/positionRisk'
    ])
    expect(snapshot).toMatchObject({
      connectionId: 'binance-primary', exchangeId: 'binance', observedAt: NOW, fetchedAt: NOW,
      status: 'complete', missingReasons: []
    })
    const spot = snapshot.accounts.find((account) => account.accountScope === 'spot')
    expect(spot).toMatchObject({ kind: 'balances', status: 'ok' })
    expect(spot?.balances?.[0]).toMatchObject({ asset: 'BTC', nativeInstrumentId: 'BTCUSDT', total: '0.24542' })
    const derivative = snapshot.accounts.find((account) => account.accountScope === 'derivative')
    expect(derivative).toMatchObject({ kind: 'positions', status: 'ok', summary: { equity: '6284.73', unrealizedPnl: '58.87' } })
    expect(derivative?.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'ETHUSDT', positionSide: 'short', quantity: '1.5', baseAsset: 'ETH', notional: '4650',
      markPrice: '3100', liquidationPrice: '3200', marginAsset: 'USDT'
    })
  })

  it('公开元数据端点不签名、不带 API Key（币安现货 exchangeInfo / OKX instruments）', () => {
    const binance = binanceExchangeDefinition.buildRequest(binanceExchangeDefinition.instrumentMetadata.endpoints.spot, {
      credentials: { apiKey: 'key', apiSecret: 'secret' }, nowMs: Date.parse(NOW)
    })
    expect(binance.url).toBe('https://api.binance.com/api/v3/exchangeInfo')
    expect(binance.url).not.toContain('signature')
    expect(binance.url).not.toContain('timestamp')
    expect(binance.url).not.toContain('recvWindow')
    expect(binance.headers).toEqual({})

    const okx = okxExchangeDefinition.buildRequest(okxExchangeDefinition.instrumentMetadata.endpoints.spot, {
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' }, nowMs: Date.parse(NOW)
    })
    expect(okx.url).toBe('https://www.okx.com/api/v5/public/instruments?instType=SPOT')
    expect(okx.headers).toEqual({})
  })

  it('OKX：交易账户端点只请求一次（同时供现货钱包与合约摘要），资金账户单列；四块齐全且 complete', async () => {
    const { fetchImpl, calls } = recordingFetch(okxRoutes())
    const snapshot = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl,
      now: () => NOW
    })
    expect(calls.filter((call) => call.startsWith('/api/v5/account/balance'))).toHaveLength(1)
    expect(calls.filter((call) => call.startsWith('/api/v5/public/instruments'))).toHaveLength(2)
    expect(snapshot.status).toBe('complete')
    expect(snapshot.accounts.map((account) => [account.kind, account.accountScope, account.wallet ?? null])).toEqual([
      ['balances', 'spot', 'trading'],
      ['balances', 'spot', 'funding'],
      ['summary', 'derivative', null],
      ['positions', 'derivative', null]
    ])
    expect(snapshot.accounts[0]?.balances?.find((balance) => balance.asset === 'BTC')).toMatchObject({
      nativeInstrumentId: 'BTC-USDT', total: '0.1432'
    })
    expect(snapshot.accounts[1]?.balances?.[0]).toMatchObject({ asset: 'BTC', total: '0.04' })
    expect(snapshot.accounts[2]?.summary).toEqual({ equity: '3284.17', equityAsset: 'USDT', unrealizedPnl: '24.97' })
    expect(snapshot.accounts[3]?.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'ETH-USDT-SWAP', quantity: '1.5', nativeQuantity: '15', baseAsset: 'ETH'
    })
  })

  it('OKX 无合约持仓：未实现盈亏为事实 0、无 missing-field、快照 complete；positions 读不到仍 partial+missing-field', async () => {
    const { fetchImpl } = recordingFetch(okxRoutes({
      '/api/v5/account/balance': () => fakeResponse({
        code: '0',
        data: [{
          totalEq: '1429.82',
          details: [{ ccy: 'BTC', cashBal: '0.1432', availBal: '0.1432', frozenBal: '0', eq: '0.1432' }]
        }]
      }),
      '/api/v5/account/positions': () => fakeResponse({ code: '0', data: [] })
    }))
    const snapshot = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl,
      now: () => NOW
    })
    expect(snapshot.status).toBe('complete')
    expect(snapshot.missingReasons).toEqual([])
    const summary = snapshot.accounts.find((account) => account.kind === 'summary')
    expect(summary?.status).toBe('ok')
    expect(summary?.summary).toEqual({ equity: '1429.82', equityAsset: 'USDT', unrealizedPnl: '0' })
    expect(summary?.missingReasons).toEqual([])
    expect(snapshot.accounts.find((account) => account.kind === 'positions')).toMatchObject({
      status: 'ok', positions: [], missingReasons: []
    })

    const positionsFailed = recordingFetch(okxRoutes({
      '/api/v5/account/positions': () => fakeResponse({ code: '50001', msg: 'system error' }, 500)
    }))
    const partial = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl: positionsFailed.fetchImpl,
      now: () => NOW
    })
    expect(partial.status).toBe('partial')
    const partialSummary = partial.accounts.find((account) => account.kind === 'summary')
    expect(partialSummary?.missingReasons).toContain('missing-field')
  })

  it('任一钱包端点失败：该块 unavailable、整体 partial，其余块照常；原因码闭集', async () => {
    const { fetchImpl } = recordingFetch(okxRoutes({
      '/api/v5/asset/balances': () => fakeResponse({ code: '50001', msg: 'system error' }, 500)
    }))
    const snapshot = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl,
      now: () => NOW
    })
    expect(snapshot.status).toBe('partial')
    const funding = snapshot.accounts.find((account) => account.wallet === 'funding')
    expect(funding).toMatchObject({ status: 'unavailable', missingReasons: ['wallet-unavailable', 'exchange-unavailable'] })
    expect(snapshot.accounts.find((account) => account.wallet === 'trading')?.status).toBe('ok')
    expect(snapshot.accounts.find((account) => account.kind === 'positions')?.status).toBe('ok')
    expect(snapshot.missingReasons).toContain('exchange-unavailable')
    expect(snapshot.missingReasons).toContain('wallet-unavailable')
  })

  it('响应形状非法：不当作 ok 空数据，落 unavailable/source-unreadable 且整体 partial/unavailable', async () => {
    const { fetchImpl } = recordingFetch(binanceRoutes({
      '/api/v3/account': () => fakeResponse({}),
      '/fapi/v2/account': () => fakeResponse({ totalMarginBalance: '100', positions: [] })
    }))
    const snapshot = await fetchAccountSnapshot({
      definition: binanceExchangeDefinition,
      connectionId: 'binance-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret' },
      fetchImpl,
      now: () => NOW
    })
    expect(snapshot.status).toBe('partial')
    const spot = snapshot.accounts.find((account) => account.accountScope === 'spot')
    expect(spot).toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(snapshot.missingReasons).toContain('source-unreadable')
    const derivative = snapshot.accounts.find((account) => account.accountScope === 'derivative' && account.kind === 'positions')
    expect(derivative?.missingReasons).toContain('missing-field')

    const badOkx = recordingFetch(okxRoutes({
      '/api/v5/account/balance': () => fakeResponse({ code: '0', data: 'bad' })
    }))
    const okxSnapshot = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl: badOkx.fetchImpl,
      now: () => NOW
    })
    expect(okxSnapshot.status).not.toBe('complete')
    expect(okxSnapshot.accounts.find((account) => account.wallet === 'trading')).toMatchObject({
      status: 'unavailable', missingReasons: ['wallet-unavailable', 'source-unreadable']
    })
    expect(okxSnapshot.accounts.find((account) => account.wallet === 'funding')?.status).toBe('ok')
  })

  it('元数据缺失：不猜 OKX 合约面值，持仓数量留空并标 partial', async () => {
    const { fetchImpl, calls } = recordingFetch(okxRoutes())
    const snapshot = await fetchAccountSnapshot({
      definition: okxExchangeDefinition,
      connectionId: 'okx-primary',
      credentials: { apiKey: 'key', apiSecret: 'secret', passphrase: 'pass' },
      fetchImpl,
      now: () => NOW,
      instruments: []
    })
    expect(calls.some((call) => call.startsWith('/api/v5/public/instruments'))).toBe(false)
    expect(snapshot.status).toBe('partial')
    const positions = snapshot.accounts.find((account) => account.kind === 'positions')
    expect(positions?.positions?.[0]).toMatchObject({ quantity: null, baseAsset: null, availability: 'unavailable' })
    expect(snapshot.missingReasons).toContain('instrument-metadata-unavailable')
  })
})
