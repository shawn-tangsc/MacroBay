/**
 * 日历读工具（`query_macro_calendar` / `get_calendar_state`）的入参与产出声明。
 *
 * 从产品 `agent-capabilities/readCapabilitySchemas.ts` 归位到 event-watch：日历的 schema
 * 与 handler（`tools/readCalendarHandlers.ts`）同住一个能力包；产品只保留聚合薄壳。
 * 顶层 name/property 形状不变，模型看到的就是这一份。
 */
const caveatsSchema = { type: 'array', items: { type: 'string' } } as const

export const macroCalendarMonthInputSchema = {
  type: 'object',
  required: ['month', 'asOf'],
  additionalProperties: false,
  properties: {
    month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' },
    asOf: { type: 'string', format: 'date-time' },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' },
    maxEvents: { type: 'integer', minimum: 1, maximum: 300 }
  }
} as const

export const macroCalendarMonthOutputSchema = {
  type: 'object',
  required: ['state', 'month', 'asOf', 'official', 'market', 'events', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    month: { type: 'string' },
    asOf: { type: 'string', format: 'date-time' },
    from: { type: 'string' },
    to: { type: 'string' },
    truncated: { type: 'boolean' },
    totalEvents: { type: 'integer' },
    official: {
      type: 'object',
      required: ['state', 'eventCount'],
      properties: {
        state: { type: 'string' },
        eventCount: { type: 'integer' },
        failureCode: { type: 'string' }
      }
    },
    market: {
      type: 'object',
      required: ['state', 'eventCount'],
      properties: {
        state: { type: 'string' },
        eventCount: { type: 'integer' },
        pages: { type: 'integer' },
        failureCode: { type: 'string' }
      }
    },
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['official', 'market'] },
          eventKey: { type: 'string' },
          title: { type: 'string' },
          scheduledAt: { type: ['string', 'null'] },
          scheduledDate: { type: 'string' },
          countryName: { type: 'string' },
          importance: { type: 'string' },
          lifecycleState: { type: 'string' },
          actual: { type: 'string' },
          previous: { type: 'string' },
          consensus: { type: 'string' },
          surprise: { type: 'string', enum: ['beat', 'miss', 'inline', 'consensus-unavailable'] },
          surpriseValue: { type: 'number' },
          surpriseUnit: { type: 'string', enum: ['pp', 'relative-percent'] },
          surpriseReason: { type: 'string', enum: ['missing-actual', 'missing-consensus', 'unit-mismatch', 'non-numeric'] }
        }
      }
    },
    caveats: caveatsSchema,
    failureCode: { type: 'string' }
  }
} as const

export const calendarStateInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

export const calendarStateOutputSchema = {
  type: 'object',
  required: ['state', 'providers', 'releaseTimes', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    providers: {
      type: 'array',
      items: {
        type: 'object',
        required: ['providerId', 'enabled', 'configured'],
        properties: {
          providerId: { type: 'string' },
          enabled: { type: ['boolean', 'null'] },
          configured: { type: 'boolean' }
        }
      }
    },
    releaseTimes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['eventKey', 'scheduledAt', 'scheduledDate'],
        properties: {
          eventKey: { type: 'string' },
          scheduledAt: { type: 'string' },
          scheduledDate: { type: 'string' }
        }
      }
    },
    caveats: caveatsSchema
  }
} as const
