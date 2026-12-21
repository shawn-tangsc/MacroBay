import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

import { analysisSlotTickPolicy } from './sessionSlotTick'

/**
 * 盘口三场开盘的定时作业定义（B4-4 续件：产品根 `jobs/registerMarketAnalysisJobs.ts` 里
 * 原属盘口的 `sessionSlotDefinition` 按能力归属接管到本包）。
 *
 * 作业 id 迁移期沿用产品旧前缀（`<productId>.analysisSessionSlots`），字符串不变；排期与
 * 启用开关（`applySchedules`）仍由产品装配统一控制——本能力只提供定义，不自行 setSchedule。
 * 产品装配接线：`marketOpenSessionSlotsJobDefinition(productId)`（由平台 registerAnalysisRunJobs 注入）。
 */
export function marketOpenSessionSlotsJobDefinition(productId: string) {
  const id = jobDefinitionIdOf(productId, 'analysisSessionSlots')
  return {
    id,
    owner: 'product' as const,
    productId,
    handlerId: id,
    title: 'Serve the market analysis session slots',
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: analysisSlotTickPolicy.intervalMs, anchor: 'lastComplete' as const },
    payload: {}
  }
}
