import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { PriceCandlesAccess } from '../market-candles/priceCandlesAccess'
import type { PriceCandlesResult } from '../market-candles/priceCandlesService'
import { usEquitySymbols } from '../market-candles/usEquityUniverse'

const priceCandlesInputSchema = {
  type: 'object',
  required: ['symbol', 'interval', 'from', 'to'],
  additionalProperties: false,
  properties: {
    symbol: { type: 'string', enum: [...usEquitySymbols] },
    interval: { type: 'string', enum: ['1d', '5m'] },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' }
  }
} as const

const priceCandlesOutputSchema = {
  type: 'object',
  required: ['state', 'symbol', 'interval', 'from', 'to', 'candles', 'sourceIds', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'partial', 'unavailable'] },
    symbol: { type: 'string' },
    interval: { type: 'string' },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' },
    candles: {
      type: 'array',
      items: {
        type: 'object',
        required: ['date', 'openMs', 'open', 'high', 'low', 'close', 'observedAt'],
        properties: {
          date: { type: 'string' },
          openMs: { type: 'integer' },
          open: { type: 'number' },
          high: { type: 'number' },
          low: { type: 'number' },
          close: { type: 'number' },
          volume: { type: 'number' },
          observedAt: { type: 'string', format: 'date-time' }
        }
      }
    },
    sourceIds: { type: 'array', items: { type: 'string' } },
    fetchedAt: { type: 'string', format: 'date-time' },
    failureCode: { type: 'string' },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const priceCandlesTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '按需取一段已收盘的美股个股 K 线（拉取式缓存，唯一触发是这次提问）：品种闭集见登记表（10 只，'
    + '池外回 symbol-not-in-pool），粒度 1d（回溯 400 个自然日）与 5m（回溯 7 个自然日、单次最多 500 根），'
    + '区间由 from/to 指定，超出回 before-retention 而不是静默截断。'
    + '5m 只给已收盘的根，最新未收盘那根不进表也不返回（此刻的价走报价口）；'
    + '同一区间在缓存有效期内再问不会再次请求第三方；今天这根未收盘的不出现，也不算缺口，不因此外呼。'
    + 'state=partial 表示给了本地旧段但这次没补上，一定同时带 failureCode 与 fetchedAt；'
    + 'candles 为空且 failureCode=no-bars-in-range 才是「这段本来没有」，'
    + '其余失败各有原因码（超频/延时/源被关/品种或粒度不支持/凭据不对/读不到），不许折成一句「没有数据」。'
    + '只读取：命中缓存不打第三方，只有本地缺尾部且过期才取一次并落库；不注册定时作业、不轮询、不触发采集。',
  title: { 'zh-CN': '按需取 K 线', 'en-US': 'Price candles on demand' },
  inputSchema: priceCandlesInputSchema,
  outputSchema: priceCandlesOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-price-candles'
})

const DATE_ONLY = 10
const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, DATE_ONLY)
const isoInstant = (ms: number): string => new Date(ms).toISOString()

let boundAccess: PriceCandlesAccess | undefined

/** 产品装配处的晚绑定端口：存取数链路由产品按数据目录与凭据端注入，包内不 import 产品。 */
export function setPriceCandlesToolAccess(access: PriceCandlesAccess | undefined): void {
  boundAccess = access
}

/** 报价工具与公开读口共用同一条已绑定的按需数据链。 */
export function getBoundPriceCandlesAccess(): PriceCandlesAccess | undefined {
  return boundAccess
}

export async function handleGetPriceCandles(input: unknown): Promise<unknown> {
  const record = (input ?? {}) as Record<string, unknown>
  const symbol = typeof record['symbol'] === 'string' ? record['symbol'] : ''
  const interval = typeof record['interval'] === 'string' ? record['interval'] : ''
  const from = typeof record['from'] === 'string' ? Date.parse(record['from']) : Number.NaN
  const to = typeof record['to'] === 'string' ? Date.parse(record['to']) : Number.NaN
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    throw new Error('price-candles-invalid-range')
  }

  const access = boundAccess
  // 接线缺席要说出来：返回空数组会被读成「这段没有数据」，那是另一种缺陷。
  if (access === undefined) throw new Error('price-candles-not-wired')
  let result: PriceCandlesResult
  try {
    result = await access.get({ symbol, interval, fromMs: from, toMs: to })
  } catch {
    return {
      state: 'unavailable',
      symbol,
      interval,
      from: isoInstant(from),
      to: isoInstant(to),
      candles: [],
      sourceIds: [],
      caveats: ['market-candles-storage-unavailable']
    }
  }

  return {
    state: result.state,
    symbol: result.symbol,
    interval: result.interval,
    from: isoInstant(from),
    to: isoInstant(to),
    candles: result.candles.map((candle) => ({
      date: isoDate(candle.openMs),
      openMs: candle.openMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      ...(candle.volume === undefined ? {} : { volume: candle.volume }),
      observedAt: isoInstant(candle.observedAtMs)
    })),
    sourceIds: [...result.sourceIds],
    ...(result.fetchedAtMs === undefined ? {} : { fetchedAt: isoInstant(result.fetchedAtMs) }),
    ...(result.failureCode === undefined ? {} : { failureCode: result.failureCode }),
    caveats: []
  }
}
