import type { AnalysisAgentRole, AnalysisTriggerKeyDeclaration } from './hooks'

/**
 * 能力分析角色/触发的静态投影（构建期由能力 `analysis/hooks.ts` 的 `agentRole`/`triggerKeys` 生成）。
 * 只含可序列化数据；渲染层可安全读取，不引入任何能力实现或 node 依赖。
 */
export type CapabilityAnalysisRoleProjectionEntry = Readonly<{
  capabilityId: string
  analysisKind: string
  analysisId: string
  agentRole?: AnalysisAgentRole
  triggerKeys: readonly AnalysisTriggerKeyDeclaration[]
}>
