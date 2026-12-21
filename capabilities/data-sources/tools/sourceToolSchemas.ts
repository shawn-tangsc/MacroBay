import type { CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'

/**
 * data-sources 的写/交接工具 schema（`configure_intelligence_source`、
 * `operate_intelligence_source`、`configure_translation`、`request_source_credential`）。
 * 形状从原产品 `writeCapabilitySchemas` 与 intelligence 的源写 schema 迁入；handler 在
 * `sourceToolHandlers.ts`，动作允许表与 schema 由同一处导出，避免「动作能传但 schema 没有」。
 */

const actionSchema = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

const auditProperties = {
  revisionBefore: { type: 'string' },
  revisionAfter: { type: 'string' },
  changed: { type: 'object' },
  auditFailed: { type: 'boolean' }
} as const

const auditRequired = ['revisionBefore', 'revisionAfter', 'changed'] as const

const sourceConfigOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['state', ...auditRequired],
  properties: {
    state: { type: 'string', enum: ['saved'] },
    sourceId: { type: 'string' },
    enabled: { type: 'boolean' },
    ...auditProperties
  }
} as const

const sourceOperationOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...auditRequired],
  properties: {
    sourceId: { type: 'string' },
    itemId: { type: 'string' },
    action: { type: 'string' },
    queuedAt: { type: 'string' },
    ok: { type: 'boolean' },
    message: { type: 'string' },
    testedAt: { type: 'string' },
    failureCode: { type: 'string' },
    state: { type: 'string' },
    assessmentCount: { type: 'integer' },
    failedCount: { type: 'integer' },
    ...auditProperties
  }
} as const

export const configureIntelligenceSourceInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema(['save-profile', 'set-enabled']),
    sourceId: { type: 'string', 'x-maxStringLength': 160 },
    collectionPreset: { type: 'string', enum: ['manual', 'balanced', 'frequent'] },
    monitoredSymbols: { type: 'array', maxItems: 200, items: { type: 'string' } },
    enabled: { type: 'boolean' },
    // Declared only so the action guard can name it; no action accepts it.
    credentialRef: { type: 'string' }
  }
} as const

export const operateIntelligenceSourceInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema(['run-now', 'test-connection', 'retry-assessment']),
    sourceId: { type: 'string', 'x-maxStringLength': 160 },
    itemId: { type: 'string', 'x-maxStringLength': 160 }
  }
} as const

export const configureIntelligenceSourceOutputSchema = sourceConfigOutputSchema
export const operateIntelligenceSourceOutputSchema = sourceOperationOutputSchema

const translationOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...auditRequired],
  properties: {
    state: { type: 'string', enum: ['saved', 'queued'] },
    queuedAt: { type: 'string' },
    queuedCount: { type: 'integer' },
    reason: { type: 'string' },
    targetLocale: { type: 'string' },
    ...auditProperties
  }
} as const

export const configureTranslationInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema(['save-settings', 'queue-missing', 'retry-failed']),
    autoTranslateEnabled: { type: 'boolean' },
    targetLocale: { type: 'string', enum: ['follow-app', 'zh-CN', 'en-US'] },
    providerId: { type: 'string', 'x-maxStringLength': 128 },
    modelId: { type: 'string', 'x-maxStringLength': 160 },
    translateTitle: { type: 'boolean' },
    translateSummary: { type: 'boolean' },
    translateEvidenceExcerpt: { type: 'boolean' },
    itemIds: { type: 'array', maxItems: 200, items: { type: 'string' } },
    clusterIds: { type: 'array', maxItems: 200, items: { type: 'string' } },
    filters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        timeRange: { type: 'string', enum: ['24h', '7d', '30d', 'all'] },
        sourceIds: { type: 'array', maxItems: 100, items: { type: 'string' } },
        sourceGroup: { type: 'string', 'x-maxStringLength': 120 },
        scope: { type: 'string', 'x-maxStringLength': 120 },
        symbol: { type: 'string', 'x-maxStringLength': 60 },
        limit: { type: 'integer', minimum: 1, maximum: 500 }
      }
    }
  }
} as const

export const configureTranslationOutputSchema = translationOutputSchema

export const requestSourceCredentialInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['sourceId'],
  properties: {
    sourceId: { type: 'string', 'x-maxStringLength': 160 }
  }
} as const

export const requestSourceCredentialOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['handoff', 'sourceId', 'settingsDrawer', 'fields'],
  properties: {
    handoff: { type: 'string', enum: ['credential-entry'] },
    sourceId: { type: 'string' },
    settingsDrawer: {
      type: 'object',
      additionalProperties: false,
      required: ['productId', 'menuId'],
      properties: {
        productId: { type: 'string' },
        menuId: { type: 'string', enum: ['sources'] }
      }
    },
    fields: { type: 'array', items: { type: 'string' } }
  }
} as const

export const dataSourcesWriteActionRules: Readonly<Record<string, CapabilityActionRules>> = {
  configure_intelligence_source: {
    'save-profile': {
      fields: ['sourceId', 'collectionPreset', 'monitoredSymbols'],
      required: ['sourceId']
    },
    'set-enabled': { fields: ['sourceId', 'enabled'], required: ['sourceId', 'enabled'] }
  },
  operate_intelligence_source: {
    'run-now': { fields: ['sourceId'], required: ['sourceId'] },
    'test-connection': { fields: ['sourceId'], required: ['sourceId'] },
    'retry-assessment': { fields: ['itemId'], required: ['itemId'] }
  },
  configure_translation: {
    'save-settings': {
      fields: [
        'autoTranslateEnabled',
        'targetLocale',
        'providerId',
        'modelId',
        'translateTitle',
        'translateSummary',
        'translateEvidenceExcerpt'
      ],
      anyOfRequired: [
        'autoTranslateEnabled',
        'targetLocale',
        'providerId',
        'modelId',
        'translateTitle',
        'translateSummary',
        'translateEvidenceExcerpt'
      ]
    },
    'queue-missing': ['itemIds', 'clusterIds', 'filters', 'targetLocale'],
    'retry-failed': ['itemIds', 'clusterIds', 'filters', 'targetLocale']
  }
}
