/**
 * OKX（欧易）只读适配器定义（技术设计 §3.4 两所落点表）。
 *
 * 凭据三件（API Key / Secret / Passphrase）；签名只用平台注入的凭据，凭据不进 URL；
 * 合约面值从标的元数据读取（ctVal × ctMult），不在通用代码里写死。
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
import { convertContractsToBaseQuantity } from '../../domain/instrument'
import { multiplyMoney } from '../../domain/money'
import {
  nextOkxBillCursor, parseOkxFills, parseOkxIncome, parseOkxOrders
} from './okxTradeParsers'
import { absMoney, addNullable, isZeroMoney, moneyOf, subtractNullable } from './parseUtils'

const ORIGIN = 'https://www.okx.com'

const endpoint = (input: Omit<ReadOnlyEndpoint, 'method' | 'origin'>): ReadOnlyEndpoint => Object.freeze({
  origin: ORIGIN,
  method: 'GET',
  ...input
})

const SPOT_BALANCE = endpoint({ id: 'okx.account-balance', kind: 'account-balance', path: '/api/v5/account/balance' })
const ASSET_BALANCES = endpoint({ id: 'okx.asset-balances', kind: 'account-balance', path: '/api/v5/asset/balances' })
const SPOT_FILLS = endpoint({
  id: 'okx.spot-fills-history', kind: 'fills', path: '/api/v5/trade/fills-history',
  query: Object.freeze({ instType: 'SPOT' }), accountScope: 'spot', marketKind: 'spot', paging: {
    limitParam: 'limit', limit: 100, startParam: 'begin', endParam: 'end',
    cursorParam: 'after', nextCursor: nextOkxBillCursor
  }
})
const POSITIONS = endpoint({ id: 'okx.positions', kind: 'positions', path: '/api/v5/account/positions', query: Object.freeze({ instType: 'SWAP' }) })
const DERIVATIVE_FILLS = endpoint({
  id: 'okx.derivative-fills-history', kind: 'fills', path: '/api/v5/trade/fills-history',
  query: Object.freeze({ instType: 'SWAP' }), accountScope: 'derivative', marketKind: 'derivative', paging: {
    limitParam: 'limit', limit: 100, startParam: 'begin', endParam: 'end',
    cursorParam: 'after', nextCursor: nextOkxBillCursor
  }
})
const INCOME = endpoint({
  id: 'okx.bills-archive', kind: 'income', path: '/api/v5/account/bills-archive', paging: {
    limitParam: 'limit', limit: 100, startParam: 'begin', endParam: 'end',
    cursorParam: 'after', nextCursor: nextOkxBillCursor
  }
})
const PERMISSION_PROBE = endpoint({ id: 'okx.account-config', kind: 'permission-probe', path: '/api/v5/account/config' })
const INSTRUMENTS_SPOT = endpoint({ id: 'okx.instruments-spot', kind: 'instruments', access: 'public', path: '/api/v5/public/instruments', query: Object.freeze({ instType: 'SPOT' }) })
const INSTRUMENTS_SWAP = endpoint({ id: 'okx.instruments-swap', kind: 'instruments', access: 'public', path: '/api/v5/public/instruments', query: Object.freeze({ instType: 'SWAP' }) })
const ORDERS_SPOT = endpoint({
  id: 'okx.orders-history-spot', kind: 'orders', path: '/api/v5/trade/orders-history',
  query: Object.freeze({ instType: 'SPOT' }), accountScope: 'spot', marketKind: 'spot'
})
const ORDERS_SWAP = endpoint({
  id: 'okx.orders-history-swap', kind: 'orders', path: '/api/v5/trade/orders-history',
  query: Object.freeze({ instType: 'SWAP' }), accountScope: 'derivative', marketKind: 'derivative'
})

function buildRequest(endpointDef: ReadOnlyEndpoint, input: ExchangeRequestInput): BuiltExchangeRequest {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(endpointDef.query ?? {})) params.set(key, value)
  for (const [key, value] of Object.entries(input.query ?? {})) params.set(key, value)
  if (endpointDef.access === 'public') {
    const query = params.toString()
    return {
      method: 'GET',
      url: `${endpointDef.origin}${endpointDef.path}${query === '' ? '' : `?${query}`}`,
      headers: {}
    }
  }
  const apiKey = input.credentials.apiKey
  const apiSecret = input.credentials.apiSecret
  const passphrase = input.credentials.passphrase
  if (apiKey === undefined || apiSecret === undefined || passphrase === undefined) {
    throw new Error('okx-missing-credentials')
  }
  if (endpointDef.needsInstrument === true && input.nativeInstrumentId !== undefined) {
    params.set('instId', input.nativeInstrumentId)
  }
  const query = params.toString()
  const requestPath = `${endpointDef.path}${query === '' ? '' : `?${query}`}`
  const timestamp = new Date(input.nowMs).toISOString()
  const prehash = `${timestamp}${endpointDef.method}${requestPath}`
  const sign = createHmac('sha256', apiSecret).update(prehash).digest('base64')
  return {
    method: endpointDef.method,
    url: `${endpointDef.origin}${requestPath}`,
    headers: {
      'OK-ACCESS-KEY': apiKey,
      'OK-ACCESS-SIGN': sign,
      'OK-ACCESS-TIMESTAMP': timestamp,
      'OK-ACCESS-PASSPHRASE': passphrase,
      'Content-Type': 'application/json'
    }
  }
}

function interpretPermissionProbe(raw: unknown): PermissionProfile {
  const data = typeof raw === 'object' && raw !== null ? (raw as { data?: unknown }).data : undefined
  const first = Array.isArray(data) && data.length > 0 && typeof data[0] === 'object' && data[0] !== null
    ? data[0] as Record<string, unknown>
    : undefined
  const perm = first !== undefined && typeof first.perm === 'string' ? first.perm : ''
  const writeFlags = perm.split(',').map((part) => part.trim()).filter((part) => part !== '' && part !== 'read_only')
  return { writeFlags }
}

function errorCodeOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const code = (raw as Record<string, unknown>).code
  if (typeof code !== 'string' || code === '' || code === '0') return null
  return code
}

function parseInstruments(raw: unknown, marketKind: 'spot' | 'derivative'): readonly InstrumentMeta[] {
  const data = typeof raw === 'object' && raw !== null ? (raw as { data?: unknown }).data : undefined
  const rows = Array.isArray(data) ? data : []
  const items: InstrumentMeta[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.instId !== 'string' || item.instId === '') continue
    if (marketKind === 'spot') {
      if (typeof item.baseCcy !== 'string' || typeof item.quoteCcy !== 'string') continue
      items.push(Object.freeze({
        exchangeId: 'okx',
        nativeInstrumentId: item.instId,
        marketKind: 'spot',
        baseAsset: item.baseCcy,
        quoteAsset: item.quoteCcy,
        settlementAsset: null,
        contractSize: null
      }))
      continue
    }
    const ctVal = typeof item.ctVal === 'string' ? item.ctVal : null
    const ctMult = typeof item.ctMult === 'string' && item.ctMult !== '' ? item.ctMult : '1'
    let contractSize: string | null = null
    if (ctVal !== null) {
      try {
        contractSize = multiplyMoney(ctVal, ctMult)
      } catch {
        contractSize = null
      }
    }
    const baseAsset = typeof item.ctValCcy === 'string' && item.ctValCcy !== ''
      ? item.ctValCcy
      : (typeof item.baseCcy === 'string' ? item.baseCcy : null)
    const quoteAsset = typeof item.settleCcy === 'string' && item.settleCcy !== ''
      ? item.settleCcy
      : (typeof item.quoteCcy === 'string' ? item.quoteCcy : null)
    if (baseAsset === null || quoteAsset === null) continue
    items.push(Object.freeze({
      exchangeId: 'okx',
      nativeInstrumentId: item.instId,
      marketKind: 'derivative',
      baseAsset,
      quoteAsset,
      settlementAsset: typeof item.settleCcy === 'string' ? item.settleCcy : null,
      contractSize
    }))
  }
  return Object.freeze(items)
}

function okxDataOf(raw: unknown): readonly unknown[] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const data = (raw as { data?: unknown }).data
  return Array.isArray(data) ? data : null
}

function okxSpotInstrumentOf(context: SnapshotParseContext, asset: string): string | null {
  // 与币安余额映射同一口径：优先 USDT 计价，其次 USDC；都没有则不猜（如稳定币自身无对应交易对）。
  for (const quote of ['USDT', 'USDC'] as const) {
    const matched = context.instruments.find((item) =>
      item.marketKind === 'spot' && item.baseAsset === asset && item.quoteAsset === quote)
    if (matched !== undefined) return matched.nativeInstrumentId
  }
  return null
}

function parseOkxTradingBalances(raw: unknown, context: SnapshotParseContext): ParsedSnapshotAccount {
  const data = okxDataOf(raw)
  const account = data?.[0]
  if (data === null || data.length === 0 || typeof account !== 'object' || account === null) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const details = (account as { details?: unknown }).details
  if (!Array.isArray(details)) return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  const rows = details
  const balances: SpotBalance[] = []
  let missingField = false
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.ccy !== 'string' || item.ccy.trim() === '') continue
    const free = moneyOf(item.availBal)
    const locked = moneyOf(item.frozenBal)
    let total = moneyOf(item.cashBal) ?? moneyOf(item.eq)
    if (total === null) total = addNullable(free, locked)
    if (total === null && free === null && locked === null) continue
    if (isZeroMoney(total)) continue
    if (total === null) missingField = true
    balances.push(Object.freeze({
      asset: item.ccy,
      nativeInstrumentId: okxSpotInstrumentOf(context, item.ccy),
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

function parseOkxFundingBalances(raw: unknown, context: SnapshotParseContext): ParsedSnapshotAccount {
  const data = okxDataOf(raw)
  if (data === null) return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  const rows = data
  const balances: SpotBalance[] = []
  let missingField = false
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.ccy !== 'string' || item.ccy.trim() === '') continue
    const free = moneyOf(item.availBal)
    const locked = moneyOf(item.frozenBal)
    let total = moneyOf(item.bal)
    if (total === null) total = addNullable(free, locked)
    const available = free ?? (total !== null && locked !== null ? subtractNullable(total, locked) : null)
    if (total === null && available === null && locked === null) continue
    if (isZeroMoney(total)) continue
    if (total === null) missingField = true
    balances.push(Object.freeze({
      asset: item.ccy,
      nativeInstrumentId: okxSpotInstrumentOf(context, item.ccy),
      free: available,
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

function okxOpenPositionCount(raw: unknown): number | null {
  const data = okxDataOf(raw)
  if (data === null) return null
  let count = 0
  for (const row of data) {
    if (typeof row !== 'object' || row === null) return null
    const pos = moneyOf((row as { pos?: unknown }).pos)
    if (pos === null) return null
    if (!isZeroMoney(pos)) count += 1
  }
  return count
}

function parseOkxDerivativeSummary(raw: unknown, _context: SnapshotParseContext, companions: readonly unknown[] = []): ParsedSnapshotAccount {
  const data = okxDataOf(raw)
  const account = data?.[0]
  if (data === null || data.length === 0 || typeof account !== 'object' || account === null) {
    return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  }
  const details = (account as { details?: unknown }).details
  if (!Array.isArray(details)) return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  const rows = details
  const marginRow = rows.find((row) =>
    typeof row === 'object' && row !== null && (row as { ccy?: unknown }).ccy === 'USDT') as Record<string, unknown> | undefined
  const equity = moneyOf(marginRow?.eq) ?? (typeof account === 'object' && account !== null
    ? moneyOf((account as Record<string, unknown>).totalEq)
    : null)
  // 无持仓时未实现盈亏是事实 0；只有持仓非空且摘要缺字段才不可用（传了 companions 才判定）。
  const openPositions = companions.length === 0 ? null : okxOpenPositionCount(companions[0])
  const summary = {
    equity,
    equityAsset: 'USDT',
    unrealizedPnl: (marginRow === undefined ? null : moneyOf(marginRow.upl))
      ?? (openPositions === 0 ? '0' : null)
  }
  return {
    status: 'ok',
    summary,
    missingReasons: equity === null || summary.unrealizedPnl === null ? ['missing-field'] : []
  }
}

function parseOkxPositions(raw: unknown, context: SnapshotParseContext): ParsedSnapshotAccount {
  const data = okxDataOf(raw)
  if (data === null) return { status: 'unavailable', missingReasons: ['source-unreadable'] }
  const rows = data
  const positions: DerivativePosition[] = []
  const missingReasons = new Set<'missing-field' | 'instrument-metadata-unavailable'>()
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    if (typeof item.instId !== 'string' || item.instId.trim() === '') continue
    const pos = moneyOf(item.pos)
    if (pos === null || isZeroMoney(pos)) continue
    const negative = pos.startsWith('-')
    const rawQuantity = absMoney(pos)
    const side: 'long' | 'short' = item.posSide === 'short' ? 'short'
      : item.posSide === 'long' ? 'long'
        : negative ? 'short' : 'long'
    const meta = context.instruments.find((candidate) =>
      candidate.marketKind === 'derivative' && candidate.nativeInstrumentId === item.instId) ?? null
    const contractSize = meta?.contractSize ?? null
    const baseQuantity = contractSize === null ? null : convertContractsToBaseQuantity(rawQuantity, contractSize)
    const positionMissing: ('instrument-metadata-unavailable' | 'missing-field')[] = []
    if (meta === null || baseQuantity === null) positionMissing.push('instrument-metadata-unavailable')
    for (const reason of positionMissing) missingReasons.add(reason)
    positions.push(Object.freeze({
      instrumentId: meta?.nativeInstrumentId ?? null,
      nativeInstrumentId: item.instId,
      positionSide: side,
      quantity: baseQuantity,
      quantityUnit: baseQuantity === null ? null : 'base' as const,
      nativeQuantity: rawQuantity,
      nativeQuantityUnit: 'contract' as const,
      baseAsset: meta?.baseAsset ?? null,
      quoteAsset: meta?.quoteAsset ?? null,
      settlementAsset: meta?.settlementAsset ?? meta?.quoteAsset ?? null,
      contractSize,
      entryPrice: moneyOf(item.avgPx),
      markPrice: moneyOf(item.markPx),
      liquidationPrice: moneyOf(item.liqPx),
      notional: moneyOf(item.notionalUsd),
      initialMargin: moneyOf(item.imr),
      unrealizedPnl: moneyOf(item.upl),
      leverage: moneyOf(item.lever),
      marginAsset: meta?.settlementAsset ?? meta?.quoteAsset ?? null,
      availability: baseQuantity === null ? 'unavailable' as const : 'available' as const,
      missingReasons: Object.freeze(positionMissing)
    }))
  }
  return {
    status: 'ok',
    positions: Object.freeze(positions),
    summary: null,
    missingReasons: Object.freeze([...missingReasons])
  }
}

export const okxExchangeDefinition: ExchangeDefinition = Object.freeze({
  exchangeId: 'okx',
  displayName: Object.freeze({ 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }),
  credentialFields: Object.freeze([
    Object.freeze({ id: 'apiKey', kind: 'text' as const, required: true, label: Object.freeze({ 'zh-CN': 'API Key', 'en-US': 'API Key' }) }),
    Object.freeze({ id: 'apiSecret', kind: 'secret' as const, required: true, label: Object.freeze({ 'zh-CN': 'Secret', 'en-US': 'Secret' }) }),
    Object.freeze({ id: 'passphrase', kind: 'secret' as const, required: true, label: Object.freeze({ 'zh-CN': 'Passphrase', 'en-US': 'Passphrase' }) })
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
    Object.freeze({
      id: 'spot-account' as const,
      title: Object.freeze({ 'zh-CN': '现货账户', 'en-US': 'Spot account' }),
      endpoints: Object.freeze([SPOT_BALANCE, ASSET_BALANCES])
    }),
    Object.freeze({ id: 'spot-fills' as const, title: Object.freeze({ 'zh-CN': '现货成交', 'en-US': 'Spot fills' }), endpoints: Object.freeze([SPOT_FILLS]) }),
    Object.freeze({ id: 'derivative-account' as const, title: Object.freeze({ 'zh-CN': 'U 本位合约账户与持仓', 'en-US': 'USD-M account and positions' }), endpoints: Object.freeze([POSITIONS]) }),
    Object.freeze({ id: 'derivative-fills' as const, title: Object.freeze({ 'zh-CN': 'U 本位合约成交', 'en-US': 'USD-M fills' }), endpoints: Object.freeze([DERIVATIVE_FILLS]) }),
    Object.freeze({ id: 'income' as const, title: Object.freeze({ 'zh-CN': '资金费与收入记录', 'en-US': 'Funding and income' }), endpoints: Object.freeze([INCOME]) })
  ]),
  instrumentMetadata: Object.freeze({
    endpoints: Object.freeze({ spot: INSTRUMENTS_SPOT, derivative: INSTRUMENTS_SWAP }),
    parser: parseInstruments
  }),
  snapshot: Object.freeze([
    Object.freeze({
      accountScope: 'spot',
      wallet: 'trading',
      kind: 'balances' as const,
      endpoint: SPOT_BALANCE,
      parse: parseOkxTradingBalances
    }),
    Object.freeze({
      accountScope: 'spot',
      wallet: 'funding',
      kind: 'balances' as const,
      endpoint: ASSET_BALANCES,
      parse: parseOkxFundingBalances
    }),
    Object.freeze({
      accountScope: 'derivative',
      kind: 'summary' as const,
      endpoint: SPOT_BALANCE,
      companions: Object.freeze([POSITIONS]),
      parse: parseOkxDerivativeSummary
    }),
    Object.freeze({
      accountScope: 'derivative',
      kind: 'positions' as const,
      endpoint: POSITIONS,
      parse: parseOkxPositions
    })
  ]),
  sync: Object.freeze({
    realtime: 'polling' as const,
    backfillWindowDays: 30,
    pollIntervalMs: 60_000,
    tradeWindows: Object.freeze({
      derivative: Object.freeze({ mode: 'rolling' as const, lookbackDays: 30 }),
      spot: Object.freeze({
        mode: 'documented-floor' as const, documentedRetentionDays: 90, perSymbol: false
      })
    }),
    endpoints: Object.freeze({
      fills: Object.freeze([SPOT_FILLS, DERIVATIVE_FILLS]),
      income: Object.freeze([INCOME]),
      orders: Object.freeze([ORDERS_SPOT, ORDERS_SWAP])
    })
  }),
  rateLimit: Object.freeze({ requestsPerWindow: 20, windowMs: 2_000, backoffMs: Object.freeze([1_000, 2_000, 4_000]) }),
  errorMapping: Object.freeze({
    codes: Object.freeze({
      '50110': 'ip-not-allowlisted' as const,
      '50111': 'invalid-credentials' as const,
      '50112': 'invalid-credentials' as const,
      '50113': 'invalid-credentials' as const,
      '50114': 'invalid-credentials' as const,
      '50115': 'invalid-credentials' as const,
      '50011': 'rate-limited' as const,
      '50001': 'exchange-unavailable' as const,
      '50004': 'exchange-unavailable' as const,
      '50013': 'exchange-unavailable' as const,
      '50026': 'exchange-unavailable' as const
    }),
    permissionCodes: Object.freeze(['50109'])
  }),
  probeInstrumentId: 'BTC-USDT-SWAP',
  tradeData: Object.freeze({
    parseFills: parseOkxFills,
    parseIncome: parseOkxIncome,
    parseOrders: parseOkxOrders
  }),
  buildRequest,
  errorCodeOf
})
