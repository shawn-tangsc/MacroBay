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
/**
 * 情绪与期权合并卡：**多一个可选 `timeZone`**。
 *
 * 为什么它和别的五条不同：这张卡的实现本来就要时区（它按读者本地日切日算分位与标签），
 * 而看板那一屏是渲染层把设置里的时区一起传进去的。暴露成工具时只声明 `asOf`，
 * 结果就是「按它的 schema 调，永远返回 unavailable；补时区又被 additionalProperties:false 拒掉」
 * （2026-12-05 实测）。所以这里补上这个入参，但**不设为必填**——chief 不该被迫知道用户时区。
 */
export const sentimentOptionsCardInputSchema = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    /**
     * IANA 时区（如 `Asia/Shanghai`）。**不传就取观潮自己的时区设置**（与看板同一个来源），
     * 传了就按传入的算并在返回里回显 `timeZoneUsed`——不许静默忽略。
     */
    timeZone: { type: 'string' }
  }
} as const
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
