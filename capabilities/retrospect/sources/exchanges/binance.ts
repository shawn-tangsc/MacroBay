/**
 * 币安（Binance）只读适配器定义（技术设计 §3.4 两所落点表）。
 *
 * 端点全部在数据表里；签名只用平台注入的凭据，凭据不进 URL；只有读类端点与 listenKey 会话管理。
 */
import { createHmac } from 'node:crypto'

import type {
  BuiltExchangeRequest,
  ExchangeDefinition,
  ExchangeRequestInput,
  InstrumentMeta,
  PermissionProfile,
  ReadOnlyEndpoint
} from '../../contracts/exchangeDefinition'

const SPOT = 'https://api.binance.com'
const FUTURES = 'https://fapi.binance.com'

const endpoint = (input: Omit<ReadOnlyEndpoint, 'method'> & { method?: 'GET' | 'POST' }): ReadOnlyEndpoint => Object.freeze({
  method: 'GET',
  ...input
})

const SPOT_ACCOUNT = endpoint({ id: 'binance.spot-account', kind: 'account-balance', origin: SPOT, path: '/api/v3/account' })
const SPOT_FILLS = endpoint({ id: 'binance.spot-fills', kind: 'fills', origin: SPOT, path: '/api/v3/myTrades', needsInstrument: true })
const DERIVATIVE_ACCOUNT = endpoint({ id: 'binance.derivative-account', kind: 'positions', origin: FUTURES, path: '/fapi/v2/account' })
const DERIVATIVE_FILLS = endpoint({ id: 'binance.derivative-fills', kind: 'fills', origin: FUTURES, path: '/fapi/v1/userTrades', needsInstrument: true })
const INCOME = endpoint({ id: 'binance.income', kind: 'income', origin: FUTURES, path: '/fapi/v1/income' })
const PERMISSION_PROBE = endpoint({ id: 'binance.permission-probe', kind: 'permission-probe', origin: SPOT, path: '/sapi/v1/account/apiRestrictions' })
const INSTRUMENTS_SPOT = endpoint({ id: 'binance.instruments-spot', kind: 'instruments', origin: SPOT, path: '/api/v3/exchangeInfo' })
const INSTRUMENTS_FUTURES = endpoint({ id: 'binance.instruments-futures', kind: 'instruments', origin: FUTURES, path: '/fapi/v1/exchangeInfo' })
const ORDERS_SPOT = endpoint({ id: 'binance.orders-spot', kind: 'orders', origin: SPOT, path: '/api/v3/allOrders', needsInstrument: true })
const ORDERS_FUTURES = endpoint({ id: 'binance.orders-futures', kind: 'orders', origin: FUTURES, path: '/fapi/v1/allOrders', needsInstrument: true })
const LISTEN_KEY_SPOT = endpoint({ id: 'binance.listen-key-spot', kind: 'session-key', method: 'POST', origin: SPOT, path: '/api/v3/userDataStream' })
const LISTEN_KEY_FUTURES = endpoint({ id: 'binance.listen-key-futures', kind: 'session-key', method: 'POST', origin: FUTURES, path: '/fapi/v1/listenKey' })

const WRITE_PERMISSION_FIELDS = [
  'enableWithdrawals', 'enableSpotAndMarginTrading', 'permitsUniversalTransfer', 'enableMargin',
  'enableFutures', 'enablePortfolioMarginTrading', 'enableVanillaOptions', 'enableInternalTransfer'
] as const

function buildRequest(endpointDef: ReadOnlyEndpoint, input: ExchangeRequestInput): BuiltExchangeRequest {
  const apiKey = input.credentials.apiKey
  const apiSecret = input.credentials.apiSecret
  if (apiKey === undefined || apiSecret === undefined) throw new Error('binance-missing-credentials')
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(endpointDef.query ?? {})) params.set(key, value)
  if (endpointDef.needsInstrument === true) {
    const symbol = input.nativeInstrumentId ?? 'BTCUSDT'
    params.set('symbol', symbol)
  }
  if (endpointDef.kind === 'session-key') {
    const queryText = params.toString()
    return {
      method: endpointDef.method,
      url: `${endpointDef.origin}${endpointDef.path}${queryText === '' ? '' : `?${queryText}`}`,
      headers: { 'X-MBX-APIKEY': apiKey }
    }
  }
  params.set('timestamp', String(Math.trunc(input.nowMs)))
  params.set('recvWindow', '5000')
  const unsigned = params.toString()
  const signature = createHmac('sha256', apiSecret).update(unsigned).digest('hex')
  const query = `${unsigned}&signature=${signature}`
  return {
    method: 'GET',
    url: `${endpointDef.origin}${endpointDef.path}?${query}`,
    headers: { 'X-MBX-APIKEY': apiKey }
  }
}

function interpretPermissionProbe(raw: unknown): PermissionProfile {
  const record = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  return { writeFlags: WRITE_PERMISSION_FIELDS.filter((field) => record[field] === true) }
}

function errorCodeOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.code === 'number') return record.code === 0 ? null : String(record.code)
  if (typeof record.code === 'string' && record.code !== '' && record.code !== '0') return record.code
  return null
}

function parseInstruments(raw: unknown, marketKind: 'spot' | 'derivative'): readonly InstrumentMeta[] {
  const record = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const symbols = Array.isArray(record.symbols) ? record.symbols : []
  const items: InstrumentMeta[] = []
  for (const symbol of symbols) {
    if (typeof symbol !== 'object' || symbol === null) continue
    const item = symbol as Record<string, unknown>
    if (typeof item.symbol !== 'string' || typeof item.baseAsset !== 'string' || typeof item.quoteAsset !== 'string') continue
    if (item.status !== undefined && item.status !== 'TRADING') continue
    if (marketKind === 'spot') {
      items.push(Object.freeze({
        exchangeId: 'binance',
        nativeInstrumentId: item.symbol,
        marketKind: 'spot',
        baseAsset: item.baseAsset,
        quoteAsset: item.quoteAsset,
        settlementAsset: null,
        contractSize: null
      }))
    } else {
      const contractSize = item.contractSize === undefined || item.contractSize === null ? null : String(item.contractSize)
      items.push(Object.freeze({
        exchangeId: 'binance',
        nativeInstrumentId: item.symbol,
        marketKind: 'derivative',
        baseAsset: item.baseAsset,
        quoteAsset: item.quoteAsset,
        settlementAsset: typeof item.marginAsset === 'string' ? item.marginAsset : item.quoteAsset,
        contractSize
      }))
    }
  }
  return Object.freeze(items)
}

export const binanceExchangeDefinition: ExchangeDefinition = Object.freeze({
  exchangeId: 'binance',
  displayName: Object.freeze({ 'zh-CN': '币安', 'en-US': 'Binance' }),
  credentialFields: Object.freeze([
    Object.freeze({ id: 'apiKey', kind: 'text' as const, required: true, label: Object.freeze({ 'zh-CN': 'API Key', 'en-US': 'API Key' }) }),
    Object.freeze({ id: 'apiSecret', kind: 'secret' as const, required: true, label: Object.freeze({ 'zh-CN': 'Secret', 'en-US': 'Secret' }) })
  ]),
  accountScopes: Object.freeze([
    Object.freeze({ id: 'spot', label: Object.freeze({ 'zh-CN': '现货', 'en-US': 'Spot' }) }),
    Object.freeze({ id: 'derivative', label: Object.freeze({ 'zh-CN': 'U 本位合约', 'en-US': 'USD-M futures' }) })
  ]),
  capabilities: Object.freeze({
    spotAccount: true, spotFills: true, derivativeAccount: true, derivativeFills: true, income: true
  }),
  permissionProbe: Object.freeze({
    endpoint: PERMISSION_PROBE,
    interpret: interpretPermissionProbe
  }),
  permissionChecks: Object.freeze([
    Object.freeze({ id: 'spot-account' as const, title: Object.freeze({ 'zh-CN': '现货账户', 'en-US': 'Spot account' }), endpoints: Object.freeze([SPOT_ACCOUNT]) }),
    Object.freeze({ id: 'spot-fills' as const, title: Object.freeze({ 'zh-CN': '现货成交', 'en-US': 'Spot fills' }), endpoints: Object.freeze([SPOT_FILLS]) }),
    Object.freeze({ id: 'derivative-account' as const, title: Object.freeze({ 'zh-CN': 'U 本位合约账户与持仓', 'en-US': 'USD-M account and positions' }), endpoints: Object.freeze([DERIVATIVE_ACCOUNT]) }),
    Object.freeze({ id: 'derivative-fills' as const, title: Object.freeze({ 'zh-CN': 'U 本位合约成交', 'en-US': 'USD-M fills' }), endpoints: Object.freeze([DERIVATIVE_FILLS]) }),
    Object.freeze({ id: 'income' as const, title: Object.freeze({ 'zh-CN': '资金费与收入记录', 'en-US': 'Funding and income' }), endpoints: Object.freeze([INCOME]) })
  ]),
  instrumentMetadata: Object.freeze({
    endpoints: Object.freeze({ spot: INSTRUMENTS_SPOT, derivative: INSTRUMENTS_FUTURES }),
    parser: parseInstruments
  }),
  sync: Object.freeze({
    realtime: 'stream' as const,
    backfillWindowDays: 30,
    endpoints: Object.freeze({
      fills: Object.freeze([SPOT_FILLS, DERIVATIVE_FILLS]),
      income: Object.freeze([INCOME]),
      orders: Object.freeze([ORDERS_SPOT, ORDERS_FUTURES])
    }),
    stream: Object.freeze({ endpoints: Object.freeze([LISTEN_KEY_SPOT, LISTEN_KEY_FUTURES]) })
  }),
  rateLimit: Object.freeze({ requestsPerWindow: 1200, windowMs: 60_000, backoffMs: Object.freeze([1_000, 2_000, 4_000]) }),
  errorMapping: Object.freeze({
    codes: Object.freeze({
      '-2014': 'invalid-credentials' as const,
      '-1022': 'invalid-credentials' as const,
      '-1003': 'rate-limited' as const,
      '-1001': 'exchange-unavailable' as const,
      '-1121': 'unknown' as const
    }),
    permissionCodes: Object.freeze(['-2015'])
  }),
  probeInstrumentId: 'BTCUSDT',
  buildRequest,
  errorCodeOf
})
