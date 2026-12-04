/**
 * 六个「面板上看得见的事实」能力的 schema（2026-12-04 从 internal-view 放出）。
 *
 * 单独一支的理由只有体积：`readCapabilitySchemas.ts` 是体积基线文件（只减不增），
 * 而这些是新增能力自己的声明。**schema 仍然只有这一处**——目录引用这里，别处不许再抄。
 *
 * 输入一律以 `asOf` 为必需的时间边界（未平仓历史另需 window）；
 * 输出只钉「state + asOf + failureCode」这一层：具体形状的权威在各查询自己的类型里。
 */
const dashboardFactInput = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: { asOf: { type: 'string', format: 'date-time' } }
} as const

const dashboardFactOutput = {
  type: 'object',
  required: ['state', 'asOf'],
  additionalProperties: true,
  properties: {
    state: { type: 'string', enum: ['available', 'stale', 'unavailable', 'source-disabled'] },
    asOf: { type: 'string' },
    failureCode: { type: 'string' }
  }
} as const

export const capitalConditionsInputSchema = dashboardFactInput
export const capitalConditionsOutputSchema = dashboardFactOutput
export const fearGreedSnapshotInputSchema = dashboardFactInput
export const fearGreedSnapshotOutputSchema = dashboardFactOutput
export const fundingRateHistoryInputSchema = dashboardFactInput
export const fundingRateHistoryOutputSchema = dashboardFactOutput
export const marketDivergenceInputSchema = dashboardFactInput
export const marketDivergenceOutputSchema = dashboardFactOutput
export const sentimentOptionsCardInputSchema = dashboardFactInput
export const sentimentOptionsCardOutputSchema = dashboardFactOutput

/** 未平仓历史还要窗口：查询本身要求它，缺了会被拒绝。 */
export const openInterestHistoryInputSchema = {
  type: 'object',
  required: ['asOf', 'window'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    window: { type: 'string' },
    includeDailyCloses: { type: 'boolean' }
  }
} as const
export const openInterestHistoryOutputSchema = dashboardFactOutput
