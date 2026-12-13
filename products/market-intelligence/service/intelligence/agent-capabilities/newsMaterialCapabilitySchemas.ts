/**
 * `get_news_material` 的入出参 schema（2026-12-13）。
 *
 * 单独成文件：`readCapabilitySchemas.ts` 已在体积基线上，只能变小；这里是一组自洽的 schema，
 * 与它的兄弟条目一起被能力目录引用。
 */
export const newsMaterialInputSchema = {
  type: 'object',
  required: ['itemId'],
  additionalProperties: false,
  properties: {
    itemId: { type: 'string' }
  }
} as const

/**
 * 新闻素材（`news_material` 一行一个字段）的结构化读口。
 * 只给判读得出的字段；runId / eventGroupId / storyKey / 版本号一律不出现在返回里。
 */
export const newsMaterialOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    itemId: { type: 'string' },
    /** 判读时间（这批字段最近一次写入的时刻）。 */
    judgedAt: { type: 'string' },
    material: {
      type: 'object',
      properties: {
        eventKind: { type: 'string' },
        entities: { type: 'array', items: { type: 'string' } },
        magnitude: { type: 'number' },
        systemic: { type: 'boolean' },
        sensitivity: { type: 'string', enum: ['high', 'medium', 'low'] },
        audience: { type: 'string' },
        worthDeepRead: { type: 'boolean' },
        deepReadReason: { type: 'string' },
        interpretation: { type: 'string' },
        markets: { type: 'array', items: { type: 'string' } },
        transmission: { type: 'string' },
        readings: { type: 'object' },
        invalidation: { type: 'string' },
        economicImpact: { type: 'string' },
        transferToDeepReview: { type: 'boolean' },
        transferReason: { type: 'string' }
      }
    },
    /** 字段级失败（只报「哪一项没取到」，不混进值里）。 */
    failedFields: { type: 'array', items: { type: 'object' } },
    message: { type: 'string' }
  }
} as const

