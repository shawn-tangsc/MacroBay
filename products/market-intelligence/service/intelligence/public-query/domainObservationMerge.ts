/**
 * 兼容转出：公共只读语义已上移 `capabilities/shared-contracts`。
 * 域闭集、查询状态闭集、单域观测与合并/兜底逻辑都只在那里有一处实现。
 */
export { mergeDomainObservation, observation, safeProject } from '@capabilities/shared-contracts'
export type { MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
