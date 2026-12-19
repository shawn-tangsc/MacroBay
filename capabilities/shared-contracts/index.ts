/**
 * 跨能力共享契约的公开入口：只含纯类型与纯函数，没有 manifest（注册表扫描按无 manifest 跳过）。
 * 跨根引用只能经这里进，包内文件按相对路径引用。
 */
export type { CapabilityAgentPersona } from './agentPersonaRow'
export type { CapabilityAgentRoleRow } from './agentRoleRow'
export { agentDeclarationFromRole } from './agentDeclarationProjection'
export type { CellReadDecision } from './cellReadDecision'
export type { EventGroupType } from './eventGroup'
export * from './analysisSessionProfile'
export * from './dragonSections'
export * from './moduleSignal'
export * from './moduleSignalRead'
export * from './moduleSignalQuery'
export * from './sessionSlots'
export * from './analysisTriggerSourcePolicy'
export * from './analysisRunDisplayStatus'
export * from './analysisConstants'
export * from './analysisModelVocabulary'
export * from './signalAnalysisBadge'
export * from './signalAnalysisView'
export * from './significanceChange'
export * from './publicationWriting'
