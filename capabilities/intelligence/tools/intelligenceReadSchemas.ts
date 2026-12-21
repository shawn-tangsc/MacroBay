/**
 * intelligence 域的读工具 schema（从产品 `agent-capabilities/readCapabilitySchemas.ts`
 * 搬入并导出，§4.1.4）：
 * - `get_intelligence_timeline`（`timelineInputSchema` / `timelineOutputSchema`）；
 * - `get_daily_pulse`（`dailyPulseInputSchema` / `dailyPulseOutputSchema`）；
 * - `get_latest_conclusion`（`latestConclusionInputSchema` / `latestConclusionOutputSchema`）。
 *
 * 只做形状声明；产品旧副本由殿开发在装配批切到本入口后删除。
 */

const stateSchema = {
  type: 'string',
  enum: ['available', 'empty', 'unavailable']
} as const

const caveatsSchema = { type: 'array', items: { type: 'string' } } as const

const timelineFiltersSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    timeRange: { type: 'string', enum: ['24h', '7d', '30d', 'all'] },
    sourceGroup: {
      type: 'string',
      enum: [
        'exchange-announcement',
        'exchange-status',
        'official-source',
        'mainstream-news',
        'macro-regulation',
        'aggregate-data-provider',
        'all'
      ]
    },
    scope: { type: 'string', enum: ['active-exposure', 'watchlist', 'both', 'all'] },
    symbol: { type: 'string' },
    status: { type: 'string' },
    eventType: { type: 'string' },
    alertDecision: { type: 'string', enum: ['notify', 'timeline-only', 'suppress', 'none', 'all'] },
    layer: {
      type: 'string',
      enum: ['macro', 'industry', 'asset', 'exchange', 'project', 'infrastructure', 'all']
    },
    direction: { type: 'string', enum: ['bullish', 'bearish', 'neutral', 'mixed', 'all'] },
    eventFamily: { type: 'string', enum: ['text-event', 'metric-event', 'mixed', 'all'] },
    sourceReliability: {
      type: 'string',
      enum: ['official', 'exchange-api', 'aggregator', 'page-extract', 'community', 'all']
    }
  }
} as const

export const timelineInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    view: { type: 'string', enum: ['timeline', 'workspace'] },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
    filters: timelineFiltersSchema
  }
} as const

export const timelineOutputSchema = {
  type: 'object',
  required: ['state', 'items', 'caveats'],
  properties: {
    state: stateSchema,
    items: { type: 'array', items: { type: 'object' } },
    caveats: caveatsSchema
  }
} as const

export const dailyPulseInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['asOf'],
  properties: {
    asOf: { type: 'string', format: 'date-time' }
  }
} as const

const dailyPulseReadingSchema = {
  type: 'object',
  required: ['id', 'group', 'state', 'window'],
  properties: {
    id: { type: 'string', enum: ['fear-greed', 'funding-btc', 'funding-eth', 'stablecoin', 'etf-btc', 'etf-eth'] },
    group: { type: 'string', enum: ['funds', 'sentiment'] },
    labelKey: { type: 'string' },
    state: { type: 'string', enum: ['available', 'stale', 'unavailable', 'source-disabled'] },
    value: { type: ['object', 'null'] },
    change: { type: ['object', 'null'] },
    changeReason: { type: 'string' },
    window: { type: 'string' },
    observedAt: { type: ['string', 'null'] },
    reason: { type: 'string' }
  }
} as const

export const dailyPulseOutputSchema = {
  type: 'object',
  required: ['state', 'asOf', 'readings', 'news', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'partial', 'unavailable'] },
    asOf: { type: 'string', format: 'date-time' },
    readings: { type: 'array', items: dailyPulseReadingSchema },
    news: {
      type: 'object',
      required: ['state'],
      properties: {
        state: { type: 'string', enum: ['available', 'empty', 'unavailable', 'source-disabled'] },
        counts: { type: 'object' },
        itemCount: { type: 'integer', minimum: 0 }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const latestConclusionInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['asOf'],
  properties: {
    asOf: { type: 'string', format: 'date-time' }
  }
} as const

export const latestConclusionOutputSchema = {
  type: 'object',
  required: ['state', 'asOf', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty'] },
    asOf: { type: 'string', format: 'date-time' },
    summaryId: { type: 'string' },
    publishedAt: { type: 'string', format: 'date-time' },
    direction: { type: 'string', enum: ['bullish', 'bearish', 'range', 'undecided', 'mixed'] },
    summary: { type: 'string' },
    change: { type: 'string' },
    conditions: { type: 'array', items: { type: 'string' } },
    invalidations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['asset', 'horizonEnd', 'text'],
        properties: {
          asset: { type: 'string', enum: ['BTC', 'ETH'] },
          horizonEnd: { type: 'string', format: 'date-time' },
          text: { type: 'string' }
        }
      }
    },
    counterEvidence: {
      type: 'array',
      items: {
        type: 'object',
        required: ['statement', 'evidenceRefId'],
        properties: { statement: { type: 'string' }, evidenceRefId: { type: 'string' } }
      }
    },
    directions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['horizon', 'direction', 'confidence'],
        properties: {
          horizon: { type: 'string', enum: ['short', 'medium', 'long'] },
          direction: { type: 'string' },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          rationale: { type: 'string' }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const
