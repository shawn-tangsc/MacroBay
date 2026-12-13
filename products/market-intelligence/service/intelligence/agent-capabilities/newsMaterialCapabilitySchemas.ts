/**
 * `get_news_material` 的入出参 schema（2026-12-13）。
 *
 * 单独成文件：`readCapabilitySchemas.ts` 已在体积基线上，只能变小；这里是一组自洽的 schema，
 * 与它的兄弟条目一起被能力目录引用。
 *
 * 两种取法（2026-12-13 用户与 Chief 定，二选一）：
 * - `itemId`：按条目直接取；
 * - `title` + `publishedAt`：按标题（原题或中文译文，完全相等）与发布时间（±60 秒）定位同一条。
 *   **找不到就明确回「找不到这条素材」**，绝不挑一条、不回落「最近一条」。
 */
export const newsMaterialInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    itemId: { type: 'string' },
    title: { type: 'string' },
    publishedAt: { type: 'string', format: 'date-time' }
  }
} as const

/**
 * 新闻素材（`news_material` 一行一个字段）的结构化读口。
 * 只给判读得出的字段；runId / eventGroupId / storyKey / 版本号一律不出现在返回里。
 *
 * `reason` 把「没有」与「读不到」分成两态（团队既定口径）：
 * - `material-not-found`：素材库正常、这条没有素材行 → message「没有这条素材」；
 * - `material-unreadable`：素材库打不开 / 读时抛错 → message「读不到素材库：原因」；
 * - `item-not-found`：无 id 取法没定位到同一条 → message「找不到这条素材」；
 * - `news-store-unreadable`：无 id 取法连新闻库都读不到 → message「读不到新闻库：原因」；
 * - `input-required`：既没 itemId 也没标题+发布时间 → 说明该怎么调。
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
    /** 取不到时说明是哪一种取不到（不许把「读不到」印成「没有」）。 */
    reason: {
      type: 'string',
      enum: ['material-not-found', 'material-unreadable', 'item-not-found', 'news-store-unreadable', 'input-required']
    },
    /** 字段级失败（只报「哪一项没取到」，不混进值里）。 */
    failedFields: { type: 'array', items: { type: 'object' } },
    message: { type: 'string' }
  }
} as const
