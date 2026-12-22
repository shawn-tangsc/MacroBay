import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { EquityQuoteResult } from '../market-candles/usEquityQuote'
import { usEquitySymbols } from '../market-candles/usEquityUniverse'
import { getBoundPriceCandlesAccess } from './priceCandlesTool'

const marketQuoteInputSchema = {
  type: 'object',
  required: ['symbol'],
  additionalProperties: false,
  properties: {
    symbol: { type: 'string', enum: [...usEquitySymbols] }
  }
} as const

const marketQuoteOutputSchema = {
  type: 'object',
  required: ['state', 'symbol', 'session', 'calendarBasis', 'sourceIds', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['live', 'delayed', 'stale', 'unavailable'] },
    symbol: { type: 'string' },
    session: {
      type: 'string',
      enum: ['pre-market', 'regular', 'after-hours', 'closed', 'closed-holiday', 'unknown']
    },
    closureKind: { type: 'string', enum: ['weekend', 'holiday', 'overnight'] },
    earlyClose: { type: 'boolean' },
    calendarBasis: { type: 'string', enum: ['source', 'rule'] },
    delayReason: { type: 'string', enum: ['provider-delay', 'market-closed'] },
    quote: {
      type: 'object',
      required: ['price'],
      properties: {
        price: { type: 'number' },
        change: { type: 'number' },
        changePercent: { type: 'number' },
        previousClose: { type: 'number' },
        open: { type: 'number' },
        high: { type: 'number' },
        low: { type: 'number' },
        volume: { type: 'number' },
        currency: { type: 'string' },
        asOfMs: { type: 'integer' }
      }
    },
    fetchedAtMs: { type: 'integer' },
    sourceIds: { type: 'array', items: { type: 'string' } },
    failureCode: { type: 'string' },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const marketQuoteTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取一只美股个股的最新报价（单只，品种闭集见登记表，池外回 symbol-not-in-pool）。'
    + '返回源状态 state（live/delayed/stale/unavailable）、交易时段 session（盘前/盘中/盘后/休市/假日休市/未知）'
    + '与报价 quote（价格、涨跌、涨跌幅、昨收、开高低、成交量、币种、源时刻 asOfMs）。'
    + 'change 与 changePercent 由数据层按价格与昨收统一计算。休市时返回最近成交价并标 session 与 delayReason=market-closed，'
    + '不改写成拿不到；拿不到时 state=unavailable 且带 failureCode，quote 整体缺省、不补 0。'
    + '按需缓存：交易时段内 60 秒内重复提问不再外呼；不注册定时采集、不轮询。',
  title: { 'zh-CN': '美股个股报价', 'en-US': 'US equity quote' },
  inputSchema: marketQuoteInputSchema,
  outputSchema: marketQuoteOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-market-quote'
})

export async function handleGetMarketQuote(input: unknown): Promise<unknown> {
  const record = (input ?? {}) as Record<string, unknown>
  const symbol = typeof record['symbol'] === 'string' ? record['symbol'] : ''
  const access = getBoundPriceCandlesAccess()
  if (access === undefined) throw new Error('market-quote-not-wired')
  let result: EquityQuoteResult
  try {
    result = await access.quote(symbol)
  } catch {
    return {
      state: 'unavailable',
      symbol: symbol.trim().toUpperCase(),
      session: 'unknown',
      calendarBasis: 'rule',
      sourceIds: [],
      failureCode: 'provider-unavailable',
      caveats: ['market-candles-storage-unavailable']
    }
  }
  return result
}
