/**
 * JSON schemas shared by the product manifest and the agent capability catalog.
 *
 * These declarations used to live in `product.manifest.ts`. They moved here so the catalog can
 * derive the manifest instead of the two lists drifting apart. The only change on the move is the
 * explicit top-level `additionalProperties: false`, which states the rule the platform validator
 * does not enforce; `strictInputGuard` already applied it.
 */

export const marketIntelligenceQueryScopeSchema = {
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

export const marketIntelligenceQueryFiltersSchema = {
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

export const marketIntelligenceTimeBoundInputSchema = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' },
    lookbackWindowMs: { type: 'number' },
    maxItems: { type: 'number' },
    scope: marketIntelligenceQueryScopeSchema,
    filters: marketIntelligenceQueryFiltersSchema
  }
} as const

export const marketIntelligenceQueryOutputSchema = {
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
    scope: marketIntelligenceQueryScopeSchema,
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

export const marketIntelligenceEvidenceInputSchema = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    evidenceRefId: { type: 'string' },
    itemId: { type: 'string' },
    impactId: { type: 'string' },
    clusterId: { type: 'string' },
    maxExcerptChars: { type: 'number' }
  }
} as const

export const marketIntelligenceAgentToolDefaults = {
  timeoutMs: 10_000,
  maxOutputBytes: 64_000
} as const

/**
 * 名册（2026-12-11）：`agentId` 可省，省了就整张表。
 * 输出里每个角色的「能取什么数」只来自能力目录；目录里查不到的工具进 caveats，不写 unknown。
 */
export const agentRosterInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    agentId: { type: 'string' }
  }
} as const

export const agentRosterOutputSchema = {
  type: 'object',
  required: ['state', 'agents'],
  additionalProperties: false,
  properties: {
    state: { type: 'string', enum: ['available'] },
    asOf: { type: 'string', format: 'date-time' },
    agents: {
      type: 'array',
      items: {
        type: 'object',
        required: ['agentId', 'name', 'title', 'role', 'enabled', 'canGoOnline', 'data'],
        additionalProperties: false,
        properties: {
          agentId: { type: 'string' },
          name: { type: 'string' },
          title: { type: 'string' },
          role: { type: 'string' },
          enabled: { type: 'boolean' },
          canGoOnline: { type: 'boolean' },
          moduleName: { type: 'string' },
          beastAge: { type: 'number' },
          formAge: { type: 'number' },
          heightCm: { type: 'number' },
          data: {
            type: 'array',
            items: {
              type: 'object',
              required: ['tool', 'label'],
              additionalProperties: false,
              properties: {
                tool: { type: 'string' },
                label: { type: 'string' }
              }
            }
          }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const
