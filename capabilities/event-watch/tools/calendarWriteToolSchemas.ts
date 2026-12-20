import type { CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'

/**
 * 日历写工具（`operate_macro_calendar`）的入参/产出声明与动作字段规则。
 *
 * 从产品 `agent-capabilities/writeCapabilitySchemas.ts` 归位到 event-watch；动作清单与
 * `tools/calendarWriteHandlers.ts` 的 handler 同住一个能力包，产品只保留聚合薄壳。
 * `confirmed` 不出现在任何动作字段里：二次确认由产品 handler 注入，模型不能传。
 */
const actionSchema = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

const auditProperties = {
  revisionBefore: { type: 'string' },
  revisionAfter: { type: 'string' },
  changed: { type: 'object' },
  auditFailed: { type: 'boolean' }
} as const

const auditRequired = ['revisionBefore', 'revisionAfter', 'changed'] as const

const calendarOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...auditRequired],
  properties: {
    state: { type: 'string' },
    providerId: { type: 'string' },
    outcome: { type: 'string' },
    eventKey: { type: 'string' },
    scheduledAt: { type: 'string' },
    scheduledDate: { type: 'string' },
    failureCode: { type: 'string' },
    schedule: { type: 'string' },
    values: { type: 'object' },
    totalEvents: { type: 'integer' },
    supportedReleaseGroups: { type: 'integer' },
    generatedEvents: { type: 'integer' },
    unsupportedEvents: { type: 'integer' },
    insertedCount: { type: 'integer' },
    rescheduledCount: { type: 'integer' },
    unchangedCount: { type: 'integer' },
    ...auditProperties
  }
} as const

export const operateMacroCalendarInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema([
      'save-provider-profile',
      'run-provider-now',
      'test-provider-connection',
      'set-release-time',
      'clear-release-time',
      'refresh-bls-employment',
      'refresh-fed-fomc',
      'sync-bls-schedule',
      'preview-manual-ics',
      'import-manual-ics'
    ]),
    providerId: { type: 'string', 'x-maxStringLength': 128 },
    enabled: { type: 'boolean' },
    eventKey: { type: 'string', 'x-maxStringLength': 160 },
    scheduledAt: { type: 'string', 'x-maxStringLength': 40 },
    scheduledDate: { type: 'string', 'x-maxStringLength': 10 },
    // The model's acknowledgement; `confirmed: true` stays private to the handler.
    acknowledgeOverwrite: { type: 'boolean' },
    year: { type: 'string', 'x-maxStringLength': 4 },
    body: { type: 'string', 'x-maxStringLength': 512 * 1024 },
    truncated: { type: 'boolean' }
  }
} as const

export const operateMacroCalendarOutputSchema = calendarOutputSchema

/** `operate_macro_calendar` 的动作-字段契约；与 `intelligenceWriteActionRules` 的该项同字。 */
export const calendarWriteActionRules: Readonly<Record<string, CapabilityActionRules>> = Object.freeze({
  operate_macro_calendar: {
    'save-provider-profile': { fields: ['providerId', 'enabled'], required: ['providerId', 'enabled'] },
    'run-provider-now': { fields: ['providerId'], required: ['providerId'] },
    'test-provider-connection': { fields: ['providerId'], required: ['providerId'] },
    'set-release-time': {
      fields: ['eventKey', 'scheduledAt', 'scheduledDate'],
      required: ['eventKey', 'scheduledAt', 'scheduledDate']
    },
    'clear-release-time': { fields: ['eventKey'], required: ['eventKey'] },
    'refresh-bls-employment': {
      fields: ['eventKey', 'acknowledgeOverwrite'],
      required: ['eventKey', 'acknowledgeOverwrite']
    },
    'refresh-fed-fomc': {
      fields: ['eventKey', 'acknowledgeOverwrite'],
      required: ['eventKey', 'acknowledgeOverwrite']
    },
    'sync-bls-schedule': { fields: ['year'], required: ['year'] },
    'preview-manual-ics': { fields: ['body', 'truncated'], required: ['body'] },
    'import-manual-ics': { fields: ['body', 'truncated'], required: ['body'] }
  }
})
