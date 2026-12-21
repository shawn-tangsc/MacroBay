/**
 * sentiment 的 `query_sentiment_snapshot` / `query_sentiment_series` 两只工具 schema。
 *
 * 形状与产品旧 `agent-capabilities/capabilitySchemas.ts` 的同名查询 schema 逐项一致：
 * 时间边界 `asOf` 必填、范围/过滤可选，输出是标准查询信封。随工具一起归能力包，
 * 产品聚合只引用这里的声明。
 */
export const sentimentQueryScopeSchema = {
  type: 'object',
  properties: {
    canonicalInstrumentId: { type: 'string' },
    venue: { type: 'string' },
    symbol: { type: 'string' },
    asset: { type: 'string' },
    sector: { type: 'string' },
    market: { type: 'string' }
  }
} as const

export const sentimentQueryFiltersSchema = {
  type: 'object',
  properties: {
    layers: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['macro', 'industry', 'asset', 'exchange', 'project', 'infrastructure']
      }
    },
    sourceIds: { type: 'array', items: { type: 'string' } },
    directions: {
      type: 'array',
      items: { type: 'string', enum: ['bullish', 'bearish', 'neutral', 'mixed'] }
    },
    minConfidence: { type: 'number' },
    horizon: { type: 'string', enum: ['15m', '1h', '4h', '24h'] }
  }
} as const

export const sentimentQueryTimeBoundInputSchema = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' },
    lookbackWindowMs: { type: 'number' },
    maxItems: { type: 'number' },
    scope: sentimentQueryScopeSchema,
    filters: sentimentQueryFiltersSchema
  }
} as const

export const sentimentQueryOutputSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'queryId',
    'queryType',
    'asOf',
    'servedAt',
    'resultHash',
    'scope',
    'timeWindow',
    'confidence',
    'caveats',
    'sourceCoverage',
    'evidenceRefs',
    'data'
  ],
  properties: {
    schemaVersion: { type: 'number' },
    queryId: { type: 'string' },
    queryType: { type: 'string' },
    asOf: { type: 'string', format: 'date-time' },
    servedAt: { type: 'string', format: 'date-time' },
    resultHash: { type: 'string' },
    scope: sentimentQueryScopeSchema,
    timeWindow: {
      type: 'object',
      required: ['to'],
      properties: {
        from: { type: 'string', format: 'date-time' },
        to: { type: 'string', format: 'date-time' },
        lookbackWindowMs: { type: 'number' }
      }
    },
    confidence: { type: 'number' },
    caveats: { type: 'array', items: { type: 'string' } },
    sourceCoverage: { type: 'array', items: { type: 'object' } },
    evidenceRefs: { type: 'array', items: { type: 'object' } },
    data: { type: 'object' }
  }
} as const
