import type { IntelligenceAgentCapability } from './capabilityTypes'

const READ_OUTPUT_BYTES = 64 * 1024

/**
 * 「按需取一段 K 线」这把（2026-12-12）。
 *
 * 为什么单独一支：`capabilityCatalog.ts` 已经在 500 行体积门禁上，`readCapabilitySchemas.ts`
 * 与 `intelligenceModule.ts` 都在基线里只能变短——把 entry 和 schema 塞进去就是顶破门禁。
 * 这不是第二份目录：同一个类型、同一个数组，`intelligenceAgentCapabilities` 用
 * `...priceCandlesCapabilities` 展开，`Record<CapabilityId, HandlerFactory>` 的编译期对账照样成立。
 *
 * 它是「行情唯一的出口」：别的 Bot 要美股历史只走这里，不各自打第三方。
 * 本批只开 QQQ 的日线——闭集写进 schema，非法请求连外呼都不会发生。
 */
const priceCandlesInputSchema = {
  type: 'object',
  required: ['symbol', 'interval', 'from', 'to'],
  additionalProperties: false,
  properties: {
    symbol: { type: 'string', enum: ['QQQ'] },
    interval: { type: 'string', enum: ['1d'] },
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

export const priceCandlesCapabilities = [
  {
    id: 'get_price_candles',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '按需取 K 线', 'en-US': 'Price candles on demand' },
    description:
      '按需取一段已收盘的日线（拉取式缓存，唯一触发是这次提问）：本批只支持 QQQ 的 1d，'
      + '区间由 from/to 指定，最多回溯 400 个自然日，超出回 before-retention 而不是静默截断。'
      + '同一区间在缓存有效期内再问不会再次请求第三方；今天这根未收盘的不出现，也不算缺口，不因此外呼。'
      + 'state=partial 表示给了本地旧段但这次没补上，一定同时带 failureCode 与 fetchedAt；'
      + 'candles 为空且 failureCode=no-bars-in-range 才是「这段本来没有」，'
      + '其余失败各有原因码（超频/延时/源被关/品种或粒度不支持/凭据不对/读不到），不许折成一句「没有数据」。'
      + '只读取：命中缓存不打第三方，只有本地缺尾部且过期才取一次并落库；不注册定时作业、不轮询、不触发采集。',
    inputSchema: priceCandlesInputSchema,
    outputSchema: priceCandlesOutputSchema,
    handlerId: 'market-intelligence.get-price-candles',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  }
] as const satisfies readonly IntelligenceAgentCapability[]
