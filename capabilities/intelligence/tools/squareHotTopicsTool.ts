import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

/**
 * 广场热门话题，作为只读能力工具（§4.1.4.1）。
 *
 * 只读已落库的那一版；handler 仍是 `square-hot-topics/squareHotTopicsTool.ts` 的现成实现，
 * 这里只放模型读到的工具元数据与 schema。
 */
const emptyInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

const squareHotTopicsOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['ok', 'expired', 'not-captured'] },
    capturedAt: { type: 'string', format: 'date-time' },
    stale: { type: 'boolean' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        required: ['rank', 'topicTag', 'topicUrl'],
        properties: {
          rank: { type: 'number' },
          topicTag: { type: 'string' },
          topicUrl: { type: 'string' },
          coinSymbol: { type: 'string' },
          coinChange: { type: 'string' },
          discussingCount: { type: 'number' }
        }
      }
    }
  }
} as const

export const squareHotTopicsTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取币安广场「热门话题」榜单（排名、话题标签、币种、涨跌、讨论数）。'
    + '限制：采集粒度 30 分钟一次，最多滞后一个周期；返回 capturedAt（最近一次成功抓到的时间）与 stale；'
    + '每一行的数值都是该行自己的读数，缺失的字段不会以 0 或他行的值出现（不要把它解释成源侧没有差异）；'
    + '过期时 state 为 expired 且**不返回 rows**，不要拿它当实时行情；从没抓到过时 state 为 not-captured，'
    + '那与「今天没有热门话题」是两件事。只读，不触发采集。',
  title: { 'zh-CN': '广场热门话题', 'en-US': 'Square hot topics' },
  inputSchema: emptyInputSchema,
  outputSchema: squareHotTopicsOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-square-hot-topics'
})
