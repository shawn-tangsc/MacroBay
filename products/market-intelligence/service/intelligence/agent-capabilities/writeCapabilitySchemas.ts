import type { CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'
import { intelligenceSourceWriteActionRules } from '@capabilities/intelligence'
import { calendarWriteActionRules } from '@capabilities/event-watch'

/**
 * Input and output schemas for the write surface (design 152 §4–§5).
 *
 * Every input declares all fields of all its actions and still keeps
 * `additionalProperties: false`; the per-action allow-list in
 * `intelligenceWriteActionRules` is what makes a field usable only by the action
 * that owns it. `credentialRef` is declared on purpose so a model that tries it
 * gets `invalid-action-fields` rather than a generic unexpected-property, and no
 * action lists it. The real credential never travels through a tool call.
 */

const actionSchema = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

const auditProperties = {
  revisionBefore: { type: 'string' },
  revisionAfter: { type: 'string' },
  changed: { type: 'object' },
  auditFailed: { type: 'boolean' }
} as const

const auditRequired = ['revisionBefore', 'revisionAfter', 'changed'] as const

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

const crossAssetOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...auditRequired],
  properties: {
    state: { type: 'string' },
    leaseId: { type: 'string' },
    expiresAt: { type: 'number' },
    assets: { type: 'object' },
    testedAt: { type: 'number' },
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
        sourceGroup: { type: 'string', 'x-maxStringLength': 120 },
        scope: { type: 'string', 'x-maxStringLength': 120 },
        symbol: { type: 'string', 'x-maxStringLength': 60 },
        limit: { type: 'integer', minimum: 1, maximum: 500 }
      }
    }
  }
} as const

export const configureCrossAssetInterfaceInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema(['acquire', 'renew', 'release', 'refresh', 'test-interface', 'cancel-test']),
    leaseId: { type: 'string', 'x-maxStringLength': 128 }
  }
} as const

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
        productId: { type: 'string', enum: ['market-intelligence'] },
        menuId: { type: 'string', enum: ['sources'] }
      }
    },
    fields: { type: 'array', items: { type: 'string' } }
  }
} as const

export const configureTranslationOutputSchema = translationOutputSchema
export const configureCrossAssetInterfaceOutputSchema = crossAssetOutputSchema

/**
 * The action-to-field contract for every write tool (design 152 §7 step 9).
 *
 * A field that belongs to no action is rejected as `invalid-action-fields`; a
 * field an action cannot omit is rejected as `missing-property` before the
 * handler runs. `confirmed` appears nowhere: the service-level confirmation is
 * injected by the handler after the reader acknowledged the overwrite.
 */
export const intelligenceWriteActionRules: Readonly<Record<string, CapabilityActionRules>> = {
  ...intelligenceSourceWriteActionRules,
  ...calendarWriteActionRules,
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
  },
  configure_cross_asset_interface: {
    acquire: [],
    renew: { fields: ['leaseId'], required: ['leaseId'] },
    release: { fields: ['leaseId'], required: ['leaseId'] },
    refresh: { fields: ['leaseId'], required: ['leaseId'] },
    'test-interface': [],
    'cancel-test': []
  }
}
