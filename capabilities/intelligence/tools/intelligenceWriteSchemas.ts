import type { CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'

/**
 * intelligence 域写工具 schema（从产品 `agent-capabilities/writeCapabilitySchemas.ts`
 * 搬入并导出）：`configure_intelligence_source` 与 `operate_intelligence_source` 的输入/输出
 * 形状与逐动作字段允许表。
 *
 * handler 仍由产品源配置服务实现（写入口与凭据边界留产品/底座）；这里只搬形状声明。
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

export const intelligenceSourceWriteActionRules: Readonly<Record<string, CapabilityActionRules>> = {
  configure_intelligence_source: {
    'save-profile': {
      fields: [
        'sourceId',
        'collectionPreset',
        'monitoredSymbols'
      ],
      required: ['sourceId']
    },
    'set-enabled': { fields: ['sourceId', 'enabled'], required: ['sourceId', 'enabled'] }
  },
  operate_intelligence_source: {
    'run-now': { fields: ['sourceId'], required: ['sourceId'] },
    'test-connection': { fields: ['sourceId'], required: ['sourceId'] },
    'retry-assessment': { fields: ['itemId'], required: ['itemId'] }
  }
}
