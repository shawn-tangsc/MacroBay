import { analysisSlotTickPolicy } from './sessionSlotTick'
import { MARKET_OPEN_SESSION_SLOTS_JOB } from './jobIds'

/**
 * 盘口三场开盘的定时作业定义（B4-4 续件：产品根 `jobs/registerMarketAnalysisJobs.ts` 里
 * 原属盘口的 `sessionSlotDefinition` 按能力归属接管到本包）。
 *
 * 作业 id 迁移期沿用旧命名空间（`<legacy-namespace>.analysisSessionSlots`），字符串不变；排期与
 * 启用开关（`applySchedules`）仍由产品装配统一控制——本能力只提供定义，不自行 setSchedule。
 * 归属读能力 id（`capabilityId: 'market-open'`），不再接产品 id。
 */
export function marketOpenSessionSlotsJobDefinition() {
  const id = MARKET_OPEN_SESSION_SLOTS_JOB
  return {
    id,
    owner: 'capability' as const,
    capabilityId: 'market-open',
    handlerId: id,
    title: 'Serve the market analysis session slots',
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: analysisSlotTickPolicy.intervalMs, anchor: 'lastComplete' as const },
    payload: {}
  }
}
