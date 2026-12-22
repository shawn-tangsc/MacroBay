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
  PermissionProfile,
  ReadOnlyEndpoint
} from '../../contracts/exchangeDefinition'
import { multiplyMoney } from '../../domain/money'

const ORIGIN = 'https://www.okx.com'

const endpoint = (input: Omit<ReadOnlyEndpoint, 'method' | 'origin'>): ReadOnlyEndpoint => Object.freeze({
  origin: ORIGIN,
  method: 'GET',
  ...input
})

const SPOT_BALANCE = endpoint({ id: 'okx.account-balance', kind: 'account-balance', path: '/api/v5/account/balance' })
const ASSET_BALANCES = endpoint({ id: 'okx.asset-balances', kind: 'account-balance', path: '/api/v5/asset/balances' })
const SPOT_FILLS = endpoint({ id: 'okx.spot-fills-history', kind: 'fills', path: '/api/v5/trade/fills-history', query: Object.freeze({ instType: 'SPOT' }) })
const POSITIONS = endpoint({ id: 'okx.positions', kind: 'positions', path: '/api/v5/account/positions', query: Object.freeze({ instType: 'SWAP' }) })
const DERIVATIVE_FILLS = endpoint({ id: 'okx.derivative-fills-history', kind: 'fills', path: '/api/v5/trade/fills-history', query: Object.freeze({ instType: 'SWAP' }) })
const INCOME = endpoint({ id: 'okx.bills-archive', kind: 'income', path: '/api/v5/account/bills-archive' })
const PERMISSION_PROBE = endpoint({ id: 'okx.account-config', kind: 'permission-probe', path: '/api/v5/account/config' })
const INSTRUMENTS_SPOT = endpoint({ id: 'okx.instruments-spot', kind: 'instruments', path: '/api/v5/public/instruments', query: Object.freeze({ instType: 'SPOT' }) })
const INSTRUMENTS_SWAP = endpoint({ id: 'okx.instruments-swap', kind: 'instruments', path: '/api/v5/public/instruments', query: Object.freeze({ instType: 'SWAP' }) })
const ORDERS_SPOT = endpoint({ id: 'okx.orders-history-spot', kind: 'orders', path: '/api/v5/trade/orders-history', query: Object.freeze({ instType: 'SPOT' }) })
const ORDERS_SWAP = endpoint({ id: 'okx.orders-history-swap', kind: 'orders', path: '/api/v5/trade/orders-history', query: Object.freeze({ instType: 'SWAP' }) })

function buildRequest(endpointDef: ReadOnlyEndpoint, input: ExchangeRequestInput): BuiltExchangeRequest {
  const apiKey = input.credentials.apiKey
  const apiSecret = input.credentials.apiSecret
  const passphrase = input.credentials.passphrase
  if (apiKey === undefined || apiSecret === undefined || passphrase === undefined) {
    throw new Error('okx-missing-credentials')
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(endpointDef.query ?? {})) params.set(key, value)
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
  sync: Object.freeze({
    realtime: 'polling' as const,
    backfillWindowDays: 30,
    pollIntervalMs: 15_000,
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
  buildRequest,
  errorCodeOf
})
