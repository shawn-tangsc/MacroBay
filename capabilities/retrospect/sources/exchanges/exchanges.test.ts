import { describe, expect, it } from 'vitest'

import type { ExchangeDefinition, ReadOnlyEndpoint } from '../../contracts/exchangeDefinition'
import {
  exchangeCatalogViolations,
  exchangeEndpointViolations
} from '../../domain/exchangeCatalog'
import { convertContractsToBaseQuantity, findInstrumentMeta } from '../../domain/instrument'
import { probeExchangeConnection } from '../../application/exchangeProbe'
import { binanceExchangeDefinition } from './binance'
import { exchangeCatalog } from './catalog'
import { okxExchangeDefinition } from './okx'

const NOW_MS = Date.parse('2026-12-22T12:00:00.000Z')
const CHECKED_AT = '2026-12-22T12:00:00.000Z'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

type Call = Readonly<{ url: string; method: string; headers: Record<string, string> }>

function recordingFetch(handler: (call: Call) => Response | Promise<Response>): Readonly<{
  fetchImpl: typeof fetch
  calls: Call[]
}> {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
    const call: Call = { url, method: init?.method ?? 'GET', headers }
    calls.push(call)
    return handler(call)
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('retrospect 只读端点与目录守卫（B1：implemented 必须带完整定义）', () => {
  it('真实目录自检全过，两所定义都完整', () => {
    expect(exchangeCatalogViolations(exchangeCatalog)).toEqual([])
    for (const entry of exchangeCatalog) {
      if (entry.listCategory === 'implemented') expect(entry.definition.exchangeId).toBe(entry.exchangeId)
    }
  })

  it('反向：已接入条目没有定义 / 端点不是读类或用了 POST（非 session-key）→ 判据报出来', () => {
    const missingDefinition = [
      { exchangeId: 'vendor-a', displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' }, listCategory: 'implemented', order: 10 }
    ] as unknown as typeof exchangeCatalog
    expect(exchangeCatalogViolations(missingDefinition).some((message) => message.includes('ExchangeDefinition'))).toBe(true)

    const badKind = {
      id: 'x.order', kind: 'order', method: 'GET', origin: 'https://example.test', path: '/order'
    } as unknown as ReadOnlyEndpoint
    expect(exchangeEndpointViolations(badKind).some((message) => message.includes('非只读类型'))).toBe(true)

    const badMethod = {
      id: 'x.balance', kind: 'account-balance', method: 'POST', origin: 'https://example.test', path: '/balance'
    } as unknown as ReadOnlyEndpoint
    expect(exchangeEndpointViolations(badMethod).some((message) => message.includes('不是只读方法'))).toBe(true)

    const sessionPost = {
      id: 'x.listen', kind: 'session-key', method: 'POST', origin: 'https://example.test', path: '/listen'
    } as unknown as ReadOnlyEndpoint
    expect(exchangeEndpointViolations(sessionPost)).toEqual([])

    const sessionPut = {
      id: 'x.listen-renew', kind: 'session-key', method: 'PUT', origin: 'https://example.test', path: '/listen'
    } as unknown as ReadOnlyEndpoint
    expect(exchangeEndpointViolations(sessionPut)).toEqual([])
    const balancePut = {
      id: 'x.balance-put', kind: 'account-balance', method: 'PUT', origin: 'https://example.test', path: '/balance'
    } as unknown as ReadOnlyEndpoint
    expect(exchangeEndpointViolations(balancePut).some((message) => message.includes('不是只读方法'))).toBe(true)

    const withBadEndpoint = [
      {
        exchangeId: 'vendor-a',
        displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' },
        listCategory: 'implemented',
        order: 10,
        definition: {
          ...binanceExchangeDefinition,
          exchangeId: 'vendor-a',
          permissionChecks: binanceExchangeDefinition.permissionChecks.map((check, index) => index === 0
            ? { ...check, endpoints: [badKind] }
            : check)
        }
      }
    ] as unknown as typeof exchangeCatalog
    expect(exchangeCatalogViolations(withBadEndpoint).some((message) => message.includes('非只读类型'))).toBe(true)

    const missingFunctions = [
      {
        exchangeId: 'vendor-a',
        displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' },
        listCategory: 'implemented',
        order: 10,
        definition: {
          ...binanceExchangeDefinition,
          exchangeId: 'vendor-a',
          buildRequest: undefined,
          errorCodeOf: undefined,
          errorMapping: { codes: 'bad' }
        }
      }
    ] as unknown as typeof exchangeCatalog
    const shapeViolations = exchangeCatalogViolations(missingFunctions)
    expect(shapeViolations.some((message) => message.includes('buildRequest'))).toBe(true)
    expect(shapeViolations.some((message) => message.includes('errorCodeOf'))).toBe(true)
    expect(shapeViolations.some((message) => message.includes('errorMapping'))).toBe(true)
  })
})

describe('币安只读适配器', () => {
  function binanceFetch(overrides: Readonly<Record<string, () => Response>> = {}): ReturnType<typeof recordingFetch> {
    return recordingFetch((call) => {
      const path = new URL(call.url).pathname
      const override = overrides[path]
      if (override !== undefined) return override()
      if (path === '/sapi/v1/account/apiRestrictions') return jsonResponse({ enableReading: true, enableWithdrawals: true })
      if (path === '/api/v3/account') return jsonResponse({ balances: [] })
      if (path === '/api/v3/myTrades') return jsonResponse([])
      if (path === '/fapi/v2/account') return jsonResponse({ assets: [], positions: [] })
      if (path === '/fapi/v1/userTrades') return jsonResponse([])
      if (path === '/fapi/v1/income') return jsonResponse([])
      return jsonResponse({}, 404)
    })
  }

  const credentials = { apiKey: 'binance-key', apiSecret: 'binance-secret-value' }

  it('5 项检查逐项可用、带写权限警示不拦、只有读类 GET 且密钥不进 URL', async () => {
    const { fetchImpl, calls } = binanceFetch()
    const result = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(result.passed).toBe(true)
    expect(result.failureCode).toBeNull()
    expect(result.permissions.map((item) => item.status)).toEqual(['available', 'available', 'available', 'available', 'available'])
    expect(result.permissions.map((item) => item.id)).toEqual([
      'spot-account', 'spot-fills', 'derivative-account', 'derivative-fills', 'income'
    ])
    expect(result.writeFlags).toEqual(['enableWithdrawals'])
    expect(calls).toHaveLength(6)
    for (const call of calls) {
      expect(call.method).toBe('GET')
      expect(call.headers['X-MBX-APIKEY']).toBe('binance-key')
      expect(call.url).not.toContain('binance-secret-value')
      expect(call.url).not.toContain('binance-key')
    }
    const fillsCall = calls.find((call) => new URL(call.url).pathname === '/api/v3/myTrades')
    expect(new URL(fillsCall!.url).searchParams.get('symbol')).toBe('BTCUSDT')
  })

  it('凭证无效 / 网络失败 / 限流 / 交易所不可用 / 只读权限不足分别映射', async () => {
    const invalid = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ code: -2014, msg: 'Invalid API-key format.' }, 401)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(invalid.failureCode).toBe('invalid-credentials')
    expect(invalid.permissions.every((item) => item.status === 'check-failed')).toBe(true)

    const network = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => { throw new Error('offline') }).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(network.failureCode).toBe('network-error')

    const rate = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ code: -1003, msg: 'Too many requests' }, 429)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(rate.failureCode).toBe('rate-limited')

    const unavailable = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ msg: 'service unavailable' }, 503)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(unavailable.failureCode).toBe('exchange-unavailable')

    const partial = await probeExchangeConnection({
      definition: binanceExchangeDefinition,
      credentials,
      fetchImpl: binanceFetch({
        '/api/v3/myTrades': () => jsonResponse({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }, 403)
      }).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(partial.passed).toBe(false)
    expect(partial.failureCode).toBe('permission-insufficient')
    expect(partial.permissions.find((item) => item.id === 'spot-fills')?.status).toBe('missing-permission')
    expect(partial.permissions.find((item) => item.id === 'spot-account')?.status).toBe('available')
  })

  it('只带期货交易权限的 Key 也要告警：enableFutures 等写权限标志逐项识别', async () => {
    for (const flag of [
      'enableFutures', 'enablePortfolioMarginTrading', 'enableVanillaOptions', 'enableInternalTransfer'
    ]) {
      const flagged = await probeExchangeConnection({
        definition: binanceExchangeDefinition,
        credentials,
        fetchImpl: binanceFetch({
          '/sapi/v1/account/apiRestrictions': () => jsonResponse({ enableReading: true, [flag]: true })
        }).fetchImpl,
        nowMs: NOW_MS,
        checkedAt: CHECKED_AT
      })
      expect(flagged.writeFlags, flag).toContain(flag)
    }
  })

  it('标的元数据解析：现货/永续各自保留原生 id 与合约面值', () => {
    const spot = binanceExchangeDefinition.instrumentMetadata.parser({
      symbols: [{ symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' }]
    }, 'spot')
    expect(spot).toEqual([{
      exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot',
      baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null
    }])
    const futures = binanceExchangeDefinition.instrumentMetadata.parser({
      symbols: [{ symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractSize: 1 }]
    }, 'derivative')
    expect(futures[0]).toMatchObject({
      nativeInstrumentId: 'BTCUSDT', marketKind: 'derivative', settlementAsset: 'USDT', contractSize: '1'
    })
  })
})

describe('OKX 只读适配器', () => {
  function okxFetch(overrides: Readonly<Record<string, () => Response>> = {}): ReturnType<typeof recordingFetch> {
    return recordingFetch((call) => {
      const url = new URL(call.url)
      const override = overrides[`${url.pathname}?${url.searchParams.get('instType') ?? ''}`] ?? overrides[url.pathname]
      if (override !== undefined) return override()
      if (url.pathname === '/api/v5/account/config') return jsonResponse({ code: '0', data: [{ perm: 'read_only,trade,withdraw' }] })
      if (url.pathname === '/api/v5/account/balance') return jsonResponse({ code: '0', data: [{}] })
      if (url.pathname === '/api/v5/asset/balances') return jsonResponse({ code: '0', data: [] })
      if (url.pathname === '/api/v5/trade/fills-history') return jsonResponse({ code: '0', data: [] })
      if (url.pathname === '/api/v5/account/positions') return jsonResponse({ code: '0', data: [] })
      if (url.pathname === '/api/v5/account/bills-archive') return jsonResponse({ code: '0', data: [] })
      return jsonResponse({ code: '0', data: [] })
    })
  }

  const credentials = { apiKey: 'okx-key', apiSecret: 'okx-secret-value', passphrase: 'okx-pass-value' }

  it('5 项检查逐项可用、三凭据只进头、现货账户检查含两个端点、轮询/合约面值声明正确', async () => {
    const { fetchImpl, calls } = okxFetch()
    const result = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(result.passed).toBe(true)
    expect(result.permissions.map((item) => item.status)).toEqual(['available', 'available', 'available', 'available', 'available'])
    expect(result.writeFlags).toEqual(['trade', 'withdraw'])
    expect(calls).toHaveLength(7)
    for (const call of calls) {
      expect(call.method).toBe('GET')
      expect(call.headers['OK-ACCESS-KEY']).toBe('okx-key')
      expect(call.headers['OK-ACCESS-PASSPHRASE']).toBe('okx-pass-value')
      expect(call.url).not.toContain('okx-secret-value')
      expect(call.url).not.toContain('okx-pass-value')
    }
    expect(okxExchangeDefinition.sync.realtime).toBe('polling')
    expect(okxExchangeDefinition.sync.pollIntervalMs).toBe(15_000)
  })

  it('缺 Passphrase 不外发请求；IP 白名单/凭证无效/限流/缺权限映射正确', async () => {
    const empty = recordingFetch(() => jsonResponse({ code: '0', data: [] }))
    const missing = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials: { apiKey: 'okx-key', apiSecret: 'okx-secret-value' },
      fetchImpl: empty.fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(missing.failureCode).toBe('invalid-credentials')
    expect(empty.calls).toHaveLength(0)

    const ip = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ code: '50110', msg: 'IP not in whitelist' }, 403)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(ip.failureCode).toBe('ip-not-allowlisted')

    const invalid = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ code: '50111', msg: 'Invalid OK-ACCESS-KEY' }, 401)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(invalid.failureCode).toBe('invalid-credentials')

    const rate = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl: recordingFetch(() => jsonResponse({ code: '50011', msg: 'Rate limit' }, 429)).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(rate.failureCode).toBe('rate-limited')

    const partial = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl: okxFetch({
        '/api/v5/trade/fills-history?SPOT': () => jsonResponse({ code: '50109', msg: 'permission denied' }, 403)
      }).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(partial.passed).toBe(false)
    expect(partial.failureCode).toBe('permission-insufficient')
    expect(partial.permissions.find((item) => item.id === 'spot-fills')?.status).toBe('missing-permission')
  })

  it('HTTP 200 + 业务码 50109 也判定缺权限（failed / permission-insufficient / missing-permission）', async () => {
    const denied = await probeExchangeConnection({
      definition: okxExchangeDefinition,
      credentials,
      fetchImpl: okxFetch({
        '/api/v5/trade/fills-history?SPOT': () => jsonResponse({ code: '50109', msg: 'permission denied' }, 200)
      }).fetchImpl,
      nowMs: NOW_MS,
      checkedAt: CHECKED_AT
    })
    expect(denied.passed).toBe(false)
    expect(denied.failureCode).toBe('permission-insufficient')
    expect(denied.permissions.find((item) => item.id === 'spot-fills')?.status).toBe('missing-permission')
  })

  it('标的元数据与合约张数折算：张数 × 面值 = 基础资产数量，面值缺失不猜', () => {
    const raw = {
      code: '0',
      data: [
        { instType: 'SWAP', instId: 'BTC-USDT-SWAP', ctVal: '0.01', ctMult: '1', ctValCcy: 'BTC', settleCcy: 'USDT' },
        { instType: 'SWAP', instId: 'NO-FACE-SWAP', ctValCcy: 'ETH', settleCcy: 'USDT' }
      ]
    }
    const meta = okxExchangeDefinition.instrumentMetadata.parser(raw, 'derivative')
    expect(meta[0]).toMatchObject({
      nativeInstrumentId: 'BTC-USDT-SWAP', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '0.01'
    })
    expect(meta[1]?.contractSize).toBeNull()
    const btc = findInstrumentMeta(meta, 'okx', 'BTC-USDT-SWAP', 'derivative')
    expect(btc).not.toBeNull()
    expect(convertContractsToBaseQuantity('3', btc?.contractSize ?? null)).toBe('0.03')
    expect(convertContractsToBaseQuantity('3', meta[1]?.contractSize ?? null)).toBeNull()
    expect(findInstrumentMeta(meta, 'okx', 'BTC-USDT', 'derivative')).toBeNull()

    const spot = okxExchangeDefinition.instrumentMetadata.parser({
      code: '0',
      data: [{ instType: 'SPOT', instId: 'BTC-USDT', baseCcy: 'BTC', quoteCcy: 'USDT' }]
    }, 'spot')
    expect(spot[0]).toMatchObject({ nativeInstrumentId: 'BTC-USDT', marketKind: 'spot', contractSize: null })
  })

  it('币安 listenKey 续期请求参数按官方区分：现货带 listenKey、合约不带查询参数', () => {
    const channels = binanceExchangeDefinition.sync.stream?.channels ?? []
    const spot = channels.find((channel) => channel.marketKind === 'spot')!
    const derivative = channels.find((channel) => channel.marketKind === 'derivative')!
    expect(spot.renewKeyParam).toBe('listenKey')
    expect(derivative.renewKeyParam).toBeUndefined()
    expect(spot.renewEndpoint?.method).toBe('PUT')
    expect(derivative.renewEndpoint?.method).toBe('PUT')
    const spotRequest = binanceExchangeDefinition.buildRequest(spot.renewEndpoint!, {
      credentials: { apiKey: 'key', apiSecret: 'secret' }, nowMs: NOW_MS,
      query: { listenKey: 'spot-key' }
    })
    expect(spotRequest.method).toBe('PUT')
    expect(spotRequest.url).toBe('https://api.binance.com/api/v3/userDataStream?listenKey=spot-key')
    expect(spotRequest.headers['X-MBX-APIKEY']).toBe('key')
    expect(spotRequest.url).not.toContain('signature')
    const futuresRequest = binanceExchangeDefinition.buildRequest(derivative.renewEndpoint!, {
      credentials: { apiKey: 'key', apiSecret: 'secret' }, nowMs: NOW_MS
    })
    expect(futuresRequest.method).toBe('PUT')
    expect(futuresRequest.url).toBe('https://fapi.binance.com/fapi/v1/listenKey')
    expect(futuresRequest.url).not.toContain('listenKey=')
    expect(futuresRequest.headers['X-MBX-APIKEY']).toBe('key')
  })

  it('definition 的同步/面值声明对 B2/B3 可用', () => {
    const def = okxExchangeDefinition
    expect(def.sync.backfillWindowDays).toBe(30)
    expect(def.sync.endpoints.fills.map((endpoint) => endpoint.id)).toEqual(['okx.spot-fills-history', 'okx.derivative-fills-history'])
    expect((binanceExchangeDefinition as ExchangeDefinition).sync.stream?.endpoints.every((item) => item.kind === 'session-key')).toBe(true)
  })
})
