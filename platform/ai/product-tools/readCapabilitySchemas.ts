/**
 * Input/output schemas for the read capabilities added in this slice.
 *
 * The nine pre-existing tool schemas stay in `capabilitySchemas.ts` because the product manifest
 * imports the same objects; these are new and only the catalog uses them.
 */

const stateSchema = {
  type: 'string',
  enum: ['available', 'empty', 'unavailable']
} as const

const caveatsSchema = { type: 'array', items: { type: 'string' } } as const

const sourceCredentialStatusSchema = {
  type: 'object',
  required: ['hasCredential'],
  properties: {
    hasCredential: { type: 'boolean' },
    lastValidatedAt: { type: 'string' }
  }
} as const

const sourceSummaryProperties = {
  sourceId: { type: 'string' },
  name: { type: 'string' },
  provider: { type: 'string' },
  category: { type: 'string' },
  visibility: { type: 'string' },
  tier: { type: 'string', enum: ['required', 'recommended', 'optional'] },
  domains: { type: 'array', items: { type: 'string', enum: ['dashboard', 'calendar'] } },
  enabled: { type: 'boolean' },
  collectionPreset: { type: 'string', enum: ['manual', 'balanced', 'frequent'] },
  scopePolicy: { type: 'string', enum: ['all', 'watchlist-priority', 'active-position-priority'] },
  retentionMode: { type: 'string', enum: ['compact', 'balanced', 'extended'] },
  rawArchiveEnabled: { type: 'boolean' },
  autoReplayAfterParserUpgrade: { type: 'boolean' },
  monitoredSymbols: { type: 'array', items: { type: 'string' } },
  credentialStatus: sourceCredentialStatusSchema
} as const

const sourceSummarySchema = {
  type: 'object',
  required: ['sourceId', 'name', 'provider', 'category', 'visibility', 'domains', 'enabled', 'credentialStatus'],
  properties: sourceSummaryProperties
} as const

export const operationsHealthInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

export const operationsHealthOutputSchema = {
  type: 'object',
  required: ['state', 'generatedAt', 'operations', 'caveats'],
  properties: {
    state: stateSchema,
    generatedAt: { type: 'string', format: 'date-time' },
    operations: {
      type: 'object',
      required: ['registeredSchedules', 'runningJobs', 'stuck'],
      properties: {
        registeredSchedules: { type: 'integer', minimum: 0 },
        runningJobs: { type: 'integer', minimum: 0 },
        lastJobAt: { type: 'string', format: 'date-time' },
        stuck: { type: 'boolean' }
      }
    },
    caveats: caveatsSchema
  }
} as const

export const listSourcesInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    domain: { type: 'string', enum: ['all', 'dashboard', 'calendar'] },
    includeDisabled: { type: 'boolean' }
  }
} as const

export const listSourcesOutputSchema = {
  type: 'object',
  required: ['state', 'revision', 'sources'],
  properties: {
    state: stateSchema,
    revision: { type: 'string' },
    sources: { type: 'array', items: sourceSummarySchema }
  }
} as const

const sourceHealthSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['runtimeStatus', 'connectivityStatus', 'consecutiveFailures'],
  properties: {
    runtimeStatus: { type: 'string', enum: ['healthy', 'degraded', 'failed', 'paused'] },
    connectivityStatus: {
      type: 'string',
      enum: ['unverified', 'connected', 'degraded', 'failed', 'paused']
    },
    lastSuccessAt: { type: 'string', format: 'date-time' },
    lastFailureAt: { type: 'string', format: 'date-time' },
    consecutiveFailures: { type: 'integer', minimum: 0 },
    collectionGap: { type: 'boolean' }
  }
} as const

const sourceScheduleSchema = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: { mode: { type: 'string', enum: ['manual'] } }
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['mode', 'intervalSeconds'],
      properties: {
        mode: { type: 'string', enum: ['interval'] },
        intervalSeconds: { type: 'integer', minimum: 1 }
      }
    }
  ]
} as const

const sourceRuntimeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['desiredState', 'schedule'],
  properties: {
    desiredState: { type: 'string', enum: ['polling', 'live', 'paused'] },
    pollingIntervalSec: { type: 'integer', minimum: 1 },
    schedule: sourceScheduleSchema
  }
} as const

export const sourceDetailInputSchema = {
  type: 'object',
  required: ['sourceId'],
  additionalProperties: false,
  properties: { sourceId: { type: 'string' } }
} as const

export const sourceDetailOutputSchema = {
  type: 'object',
  required: ['state', 'caveats'],
  additionalProperties: false,
  properties: {
    state: stateSchema,
    source: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...sourceSummaryProperties,
        definition: {
          type: 'object',
          additionalProperties: false,
          required: ['description', 'authMode', 'requiredFields'],
          properties: {
            description: { type: 'string' },
            authMode: { type: 'string', enum: ['none', 'api-key', 'optional-api-key'] },
            requiredFields: { type: 'array', items: { type: 'string' } }
          }
        },
        health: sourceHealthSchema,
        runtime: sourceRuntimeSchema
      }
    },
    caveats: caveatsSchema
  }
} as const

export const translationStatusInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

export const translationStatusOutputSchema = {
  type: 'object',
  required: ['state', 'module', 'settings', 'queue', 'caveats'],
  properties: {
    state: stateSchema,
    module: {
      type: 'object',
      properties: {
        pendingCount: { type: 'integer' },
        failedCount: { type: 'integer' },
        translatedCount: { type: 'integer' },
        lastJobAt: { type: 'string' },
        lastJobSummary: { type: 'string' }
      }
    },
    settings: {
      type: 'object',
      properties: {
        autoTranslateEnabled: { type: 'boolean' },
        targetLocale: { type: 'string' },
        resolvedTargetLocale: { type: 'string' },
        providerId: { type: 'string' },
        modelId: { type: 'string' },
        translateTitle: { type: 'boolean' },
        translateSummary: { type: 'boolean' },
        translateEvidenceExcerpt: { type: 'boolean' }
      }
    },
    queue: { type: 'object' },
    caveats: caveatsSchema
  }
} as const

export const describeCapabilitiesInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    domain: {
      type: 'string',
      enum: ['all', 'query', 'source-config', 'calendar', 'translation', 'cross-asset', 'operations']
    }
  }
} as const

export const describeCapabilitiesOutputSchema = {
  type: 'object',
  required: ['state', 'domains'],
  properties: {
    state: { type: 'string', enum: ['available'] },
    domains: {
      type: 'array',
      items: {
        type: 'object',
        required: ['domain', 'capabilities'],
        properties: {
          domain: { type: 'string' },
          capabilities: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'kind', 'title', 'description', 'requiredFields'],
              properties: {
                id: { type: 'string' },
                kind: { type: 'string', enum: ['read', 'write', 'discovery', 'handoff'] },
                title: { type: 'string' },
                description: { type: 'string' },
                requiredFields: { type: 'array', items: { type: 'string' } }
              }
            }
          }
        }
      }
    }
  }
} as const
