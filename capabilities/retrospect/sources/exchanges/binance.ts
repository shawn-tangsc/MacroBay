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
  ParsedSnapshotAccount,
  PermissionProfile,
  ReadOnlyEndpoint,
  SnapshotParseContext
} from '../../contracts/exchangeDefinition'
import type { DerivativePosition, SpotBalance } from '../../contracts/portfolioSnapshot'
import {
  nextBinanceFillCursor, parseBinanceFills, parseBinanceIncome, parseBinanceOrders
} from './binanceTradeParsers'
import { absMoney, addNullable, isZeroMoney, moneyOf } from './parseUtils'

const SPOT = 'https://api.binance.com'
const FUTURES = 'https://fapi.binance.com'
const COIN_M = 'https://dapi.binance.com'

const endpoint = (input: Omit<ReadOnlyEndpoint, 'method'> & { method?: 'GET' | 'POST' | 'PUT' }): ReadOnlyEndpoint => Object.freeze({
  method: 'GET',
  ...input
})

const SPOT_ACCOUNT = endpoint({ id: 'binance.spot-account', kind: 'account-balance', origin: SPOT, path: '/api/v3/account' })
const SPOT_FILLS = endpoint({
  id: 'binance.spot-fills', kind: 'fills', origin: SPOT, path: '/api/v3/myTrades', needsInstrument: true,
  accountScope: 'spot', marketKind: 'spot', paging: {
    limitParam: 'limit', limit: 1000, startParam: 'startTime', endParam: 'endTime',
    cursorParam: 'fromId', windowOnlyFirstPage: true, maxWindowMs: 86_399_999,
    nextCursor: nextBinanceFillCursor
  }
})
const DERIVATIVE_ACCOUNT = endpoint({ id: 'binance.derivative-account', kind: 'positions', origin: FUTURES, path: '/fapi/v2/account' })
const POSITION_RISK = endpoint({ id: 'binance.position-risk', kind: 'positions', origin: FUTURES, path: '/fapi/v3/positionRisk' })
const COIN_M_POSITIONS = endpoint({ id: 'binance.coin-m-positions', kind: 'positions', origin: COIN_M, path: '/dapi/v1/positionRisk' })
// 币安 U 本位 userTrades 的 startTime/endTime 官方上限为 7 天；按保守口径切块 <7 天（604_799_999ms）。
const DERIVATIVE_FILLS = endpoint({
  id: 'binance.derivative-fills', kind: 'fills', origin: FUTURES, path: '/fapi/v1/userTrades',
  needsInstrument: true, accountScope: 'derivative', marketKind: 'derivative', paging: {
    limitParam: 'limit', limit: 1000, startParam: 'startTime', endParam: 'endTime',
    cursorParam: 'fromId', windowOnlyFirstPage: true, maxWindowMs: 604_799_999,
    nextCursor: nextBinanceFillCursor
  }
})
const INCOME = endpoint({
  id: 'binance.income', kind: 'income', origin: FUTURES, path: '/fapi/v1/income',
  accountScope: 'derivative', marketKind: 'derivative', paging: {
    limitParam: 'limit', limit: 1000, startParam: 'startTime', endParam: 'endTime',
    pageParam: 'page', pageStart: 1
  }
})
const PERMISSION_PROBE = endpoint({ id: 'binance.permission-probe', kind: 'permission-probe', origin: SPOT, path: '/sapi/v1/account/apiRestrictions' })
const INSTRUMENTS_SPOT = endpoint({ id: 'binance.instruments-spot', kind: 'instruments', access: 'public', origin: SPOT, path: '/api/v3/exchangeInfo' })
const INSTRUMENTS_FUTURES = endpoint({ id: 'binance.instruments-futures', kind: 'instruments', access: 'public', origin: FUTURES, path: '/fapi/v1/exchangeInfo' })
const ORDERS_SPOT = endpoint({
  id: 'binance.orders-spot', kind: 'orders', origin: SPOT, path: '/api/v3/allOrders', needsInstrument: true,
  accountScope: 'spot', marketKind: 'spot'
})
const ORDERS_FUTURES = endpoint({
  id: 'binance.orders-futures', kind: 'orders', origin: FUTURES, path: '/fapi/v1/allOrders', needsInstrument: true,
  accountScope: 'derivative', marketKind: 'derivative'
})
const LISTEN_KEY_SPOT = endpoint({ id: 'binance.listen-key-spot', kind: 'session-key', method: 'POST', origin: SPOT, path: '/api/v3/userDataStream' })
const LISTEN_KEY_SPOT_RENEW = endpoint({ id: 'binance.listen-key-spot-renew', kind: 'session-key', method: 'PUT', origin: SPOT, path: '/api/v3/userDataStream' })
const LISTEN_KEY_FUTURES = endpoint({ id: 'binance.listen-key-futures', kind: 'session-key', method: 'POST', origin: FUTURES, path: '/fapi/v1/listenKey' })
const LISTEN_KEY_FUTURES_RENEW = endpoint({ id: 'binance.listen-key-futures-renew', kind: 'session-key', method: 'PUT', origin: FUTURES, path: '/fapi/v1/listenKey' })
// listenKey 约 60 分钟有效；每 30 分钟对同一 key 续期，避免整点 Natural 过期断流。
const LISTEN_KEY_RENEW_INTERVAL_MS = 30 * 60 * 1_000

const WRITE_PERMISSION_FIELDS = [
  'enableWithdrawals', 'enableSpotAndMarginTrading', 'permitsUniversalTransfer', 'enableMargin',
  'enableFutures', 'enablePortfolioMarginTrading', 'enableVanillaOptions', 'enableInternalTransfer'
] as const

function buildRequest(endpointDef: ReadOnlyEndpoint, input: ExchangeRequestInput): BuiltExchangeRequest {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(endpointDef.query ?? {})) params.set(key, value)
  for (const [key, value] of Object.entries(input.query ?? {})) params.set(key, value)
  if (endpointDef.access === 'public') {
    const queryText = params.toString()
    return {
      method: 'GET',
      url: `${endpointDef.origin}${endpointDef.path}${queryText === '' ? '' : `?${queryText}`}`,
      headers: {}
    }
  }
  const apiKey = input.credentials.apiKey
  const apiSecret = input.credentials.apiSecret
  if (apiKey === undefined || apiSecret === undefined) throw new Error('binance-missing-credentials')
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

/** 现货余额对应的下单/成交符号：优先主计价 USDT，其次 USDC；不再取该基础资产的第一个随意计价对（如 ETHARS）。 */
const SPOT_BALANCE_QUOTE_PREFERENCE = ['USDT', 'USDC'] as const

function binanceSpotInstrumentOf(context: SnapshotParseContext, asset: string): string | null {
  for (const quote of SPOT_BALANCE_QUOTE_PREFERENCE) {
    const matched = context.instruments.find((item) =>
      item.marketKind === 'spot' && item.baseAsset === asset && item.quoteAsset === quote)
    if (matched !== undefined) return matched.nativeInstrumentId
  }
  return null
}

function parseBinanceSpotSnapshot(raw: unknown, context: SnapshotParseContext): ParsedSnapshotAccount {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.balances)) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const rows = record.balances
  const balances: SpotBalance[] = []
  let missingField = false
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.asset !== 'string' || item.asset.trim() === '') continue
    const free = moneyOf(item.free)
    const locked = moneyOf(item.locked)
    const total = addNullable(free, locked)
    if (total === null && free === null && locked === null) continue
    if (isZeroMoney(total)) continue
    if (total === null) missingField = true
    balances.push(Object.freeze({
      asset: item.asset,
      nativeInstrumentId: binanceSpotInstrumentOf(context, item.asset),
      free,
      locked,
      total,
      valuation: null,
      valuationAvailability: 'unavailable' as const
    }))
  }
  return {
    status: 'ok',
    balances: Object.freeze(balances),
    summary: null,
    missingReasons: missingField ? ['missing-field'] : []
  }
}

function parseBinanceDerivativeSnapshot(
  raw: unknown,
  context: SnapshotParseContext,
  companions: readonly unknown[] = []
): ParsedSnapshotAccount {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.positions)) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const summary = {
    equity: moneyOf(record.totalMarginBalance) ?? moneyOf(record.totalWalletBalance),
    equityAsset: 'USDT',
    unrealizedPnl: moneyOf(record.totalUnrealizedProfit)
  }
  const rows = record.positions
  const riskRows = Array.isArray(companions[0]) ? companions[0] : []
  const riskByKey = new Map<string, Record<string, unknown>>()
  for (const row of riskRows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.symbol !== 'string') continue
    const key = `${item.symbol}:${String(item.positionSide ?? 'BOTH').toUpperCase()}`
    if (!riskByKey.has(key)) riskByKey.set(key, item)
  }
  const positions: DerivativePosition[] = []
  const missingReasons = new Set<'missing-field' | 'instrument-metadata-unavailable'>()
  if (summary.equity === null || summary.unrealizedPnl === null) missingReasons.add('missing-field')
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.symbol !== 'string' || item.symbol.trim() === '') continue
    const rawAmount = moneyOf(item.positionAmt)
    if (rawAmount === null || isZeroMoney(rawAmount)) continue
    const negative = rawAmount.startsWith('-')
    const quantity = absMoney(rawAmount)
    const risk = riskByKey.get(`${item.symbol}:${String(item.positionSide ?? 'BOTH').toUpperCase()}`)
    const markPrice = moneyOf(risk?.markPrice) ?? moneyOf(item.markPrice)
    const liquidationPrice = moneyOf(risk?.liquidationPrice) ?? moneyOf(item.liquidationPrice)
    const marginAsset = (typeof risk?.marginAsset === 'string' && risk.marginAsset !== ''
      ? risk.marginAsset
      : typeof item.marginAsset === 'string' && item.marginAsset !== '' ? item.marginAsset : null)
    const notionalRaw = moneyOf(risk?.notional) ?? moneyOf(item.notional)
    const entryPrice = moneyOf(risk?.entryPrice) ?? moneyOf(item.entryPrice)
    const unrealizedPnl = moneyOf(risk?.unrealizedProfit) ?? moneyOf(item.unrealizedProfit)
    const leverage = moneyOf(risk?.leverage) ?? moneyOf(item.leverage)
    const side: 'long' | 'short' = item.positionSide === 'SHORT' ? 'short'
      : item.positionSide === 'LONG' ? 'long'
        : negative ? 'short' : 'long'
    const meta = context.instruments.find((candidate) =>
      candidate.marketKind === 'derivative' && candidate.nativeInstrumentId === item.symbol) ?? null
    const positionMissing: ('instrument-metadata-unavailable' | 'missing-field')[] = []
    if (meta === null) positionMissing.push('instrument-metadata-unavailable')
    if (markPrice === null || liquidationPrice === null || notionalRaw === null || marginAsset === null) {
      positionMissing.push('missing-field')
    }
    for (const reason of positionMissing) missingReasons.add(reason)
    positions.push(Object.freeze({
      instrumentId: meta?.nativeInstrumentId ?? null,
      nativeInstrumentId: item.symbol,
      positionSide: side,
      quantity,
      quantityUnit: 'base' as const,
      nativeQuantity: quantity,
      nativeQuantityUnit: 'base' as const,
      baseAsset: meta?.baseAsset ?? null,
      quoteAsset: meta?.quoteAsset ?? null,
      settlementAsset: meta?.settlementAsset ?? meta?.quoteAsset ?? null,
      contractSize: meta?.contractSize ?? null,
      entryPrice,
      markPrice,
      liquidationPrice,
      notional: notionalRaw === null ? null : absMoney(notionalRaw),
      initialMargin: moneyOf(item.initialMargin),
      unrealizedPnl,
      leverage,
      marginAsset,
      availability: positionMissing.includes('missing-field') ? 'unavailable' as const : 'available' as const,
      missingReasons: Object.freeze(positionMissing)
    }))
  }
  return {
    status: 'ok',
    positions: Object.freeze(positions),
    summary,
    missingReasons: Object.freeze([...missingReasons])
  }
}

/** 币本位合约持仓：v1 不支持该市场，只单列不折算、不进合计、不算空；响应非法仍报 source-unreadable。 */
function parseBinanceCoinMPositions(raw: unknown): ParsedSnapshotAccount {
  if (!Array.isArray(raw)) return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  const positions: DerivativePosition[] = []
  for (const row of raw) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.symbol !== 'string' || item.symbol.trim() === '') continue
    const rawAmount = moneyOf(item.positionAmt)
    if (rawAmount === null || isZeroMoney(rawAmount)) continue
    const negative = rawAmount.startsWith('-')
    const side: 'long' | 'short' = item.positionSide === 'SHORT' ? 'short'
      : item.positionSide === 'LONG' ? 'long'
        : negative ? 'short' : 'long'
    const nativeQuantity = absMoney(rawAmount)
    positions.push(Object.freeze({
      instrumentId: null,
      nativeInstrumentId: item.symbol,
      positionSide: side,
      quantity: null,
      quantityUnit: null,
      nativeQuantity,
      nativeQuantityUnit: 'contract' as const,
      baseAsset: null,
      quoteAsset: null,
      settlementAsset: null,
      contractSize: null,
      entryPrice: moneyOf(item.entryPrice),
      markPrice: moneyOf(item.markPrice),
      liquidationPrice: moneyOf(item.liquidationPrice),
      notional: null,
      initialMargin: moneyOf(item.initialMargin),
      unrealizedPnl: moneyOf(item.unrealizedProfit),
      leverage: moneyOf(item.leverage),
      marginAsset: typeof item.marginAsset === 'string' && item.marginAsset !== '' ? item.marginAsset : null,
      availability: 'not-applicable' as const,
      missingReasons: Object.freeze(['unsupported-market' as const])
    }))
  }
  return { status: 'ok', positions: Object.freeze(positions), missingReasons: [] }
}

function parseBinanceStreamSignals(raw: unknown): {
  listenKeyExpired: boolean; symbols: readonly { symbol: string; marketKind: 'spot' | 'derivative' }[]
} {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { listenKeyExpired: false, symbols: [] }
  const record = raw as Record<string, unknown>
  if (record.e === 'listenKeyExpired') return { listenKeyExpired: true, symbols: [] }
  if (record.e === 'executionReport' && typeof record.s === 'string' && record.s !== '') {
    return { listenKeyExpired: false, symbols: [{ symbol: record.s, marketKind: 'spot' }] }
  }
  if (record.e === 'ORDER_TRADE_UPDATE' && typeof record.o === 'object' && record.o !== null) {
    const order = record.o as Record<string, unknown>
    if (typeof order.s === 'string' && order.s !== '') {
      return { listenKeyExpired: false, symbols: [{ symbol: order.s, marketKind: 'derivative' }] }
    }
  }
  return { listenKeyExpired: false, symbols: [] }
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
    Object.freeze({ id: 'derivative', label: Object.freeze({ 'zh-CN': 'U 本位合约', 'en-US': 'USD-M futures' }) }),
    Object.freeze({ id: 'coin-m', label: Object.freeze({ 'zh-CN': '币本位合约', 'en-US': 'COIN-M futures' }) })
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
  snapshot: Object.freeze([
    Object.freeze({ accountScope: 'spot', kind: 'balances' as const, endpoint: SPOT_ACCOUNT, parse: parseBinanceSpotSnapshot }),
    Object.freeze({
      accountScope: 'derivative',
      kind: 'positions' as const,
      endpoint: DERIVATIVE_ACCOUNT,
      companions: Object.freeze([POSITION_RISK]),
      parse: parseBinanceDerivativeSnapshot
    }),
    Object.freeze({
      accountScope: 'coin-m',
      kind: 'positions' as const,
      endpoint: COIN_M_POSITIONS,
      parse: (raw: unknown) => parseBinanceCoinMPositions(raw)
    })
  ]),
  sync: Object.freeze({
    realtime: 'stream' as const,
    backfillWindowDays: 30,
    tradeWindows: Object.freeze({
      derivative: Object.freeze({ mode: 'rolling' as const, lookbackDays: 30 }),
      spot: Object.freeze({ mode: 'earliest-available' as const, perSymbol: true })
    }),
    endpoints: Object.freeze({
      fills: Object.freeze([SPOT_FILLS, DERIVATIVE_FILLS]),
      income: Object.freeze([INCOME]),
      orders: Object.freeze([ORDERS_SPOT, ORDERS_FUTURES])
    }),
    stream: Object.freeze({
      endpoints: Object.freeze([LISTEN_KEY_SPOT, LISTEN_KEY_SPOT_RENEW, LISTEN_KEY_FUTURES, LISTEN_KEY_FUTURES_RENEW]),
      channels: Object.freeze([
        Object.freeze({
          accountScope: 'spot', marketKind: 'spot' as const,
          listenKeyEndpoint: LISTEN_KEY_SPOT,
          renewEndpoint: LISTEN_KEY_SPOT_RENEW,
          // 现货续期官方要求 ?listenKey=...；合约 PUT /fapi/v1/listenKey 不接受该查询参数（按 API Key 会话续期）。
          renewKeyParam: 'listenKey',
          renewIntervalMs: LISTEN_KEY_RENEW_INTERVAL_MS,
          websocketBaseUrl: 'wss://stream.binance.com:9443/ws'
        }),
        Object.freeze({
          accountScope: 'derivative', marketKind: 'derivative' as const,
          listenKeyEndpoint: LISTEN_KEY_FUTURES,
          renewEndpoint: LISTEN_KEY_FUTURES_RENEW,
          renewIntervalMs: LISTEN_KEY_RENEW_INTERVAL_MS,
          websocketBaseUrl: 'wss://fstream.binance.com/ws'
        })
      ])
    })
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
    permissionCodes: Object.freeze(['-2015']),
    tradeCodes: Object.freeze({
      '-1121': 'unsupported-symbol' as const,
      '-1100': 'invalid-request' as const,
      '-1102': 'invalid-request' as const,
      '-1104': 'invalid-request' as const,
      '-1123': 'invalid-request' as const,
      '-1130': 'invalid-request' as const,
      '-1021': 'invalid-request' as const
    })
  }),
  probeInstrumentId: 'BTCUSDT',
  tradeData: Object.freeze({
    parseFills: parseBinanceFills,
    parseIncome: parseBinanceIncome,
    parseOrders: parseBinanceOrders,
    streamSignals: parseBinanceStreamSignals
  }),
  buildRequest,
  errorCodeOf
})
