/**
 * retrospect（午马 · 持仓复盘台）能力包的公开入口。
 *
 * R52 B0：转出声明、闭集契约、交易所目录与纯领域函数；服务与读口随 B1–B4 从这里加。
 * 给渲染层组件就走 `ui/index.ts`，**本入口不许导出 `.tsx` / CSS**。
 */
export { retrospectCapabilityManifest } from './capability.manifest'
export type { RetrospectAgentDeclaration, RetrospectCapabilityManifest } from './capability.manifest'
export { RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations } from './agents/roles'

export { retrospectAgentRoles } from './agents/roles'

export { retrospectActorDeclaration } from './contracts/workLogActorDeclaration'

export * from './contracts/states'
export * from './contracts/exchangeCatalog'
export * from './contracts/exchangeDefinition'
export * from './contracts/methods'
export * from './contracts/connectionState'
export * from './contracts/egressIp'
export * from './contracts/portfolioSnapshot'
export * from './contracts/tradeLedger'
export * from './contracts/tradeParsing'
export * from './contracts/tradeRead'
export * from './contracts/jobs'
export * from './domain/money'
export * from './domain/freshness'
export * from './domain/exchangeCatalog'
export * from './domain/syncPolicy'
export * from './domain/instrument'
export * from './domain/portfolioConnections'
export * from './domain/portfolioAggregation'
export * from './domain/portfolioOverview'
export { reconstructTrades } from './domain/tradeReconstruction'
export { exchangeCatalog, listExchanges } from './sources/exchanges/catalog'
export {
  buildRetrospectJobDefinitions,
  desiredSnapshotSchedules,
  snapshotJobDefinition
} from './jobs/snapshotJob'
export {
  buildRetrospectTradeJobDefinitions,
  desiredTradeSchedules,
  retentionPruneJobDefinition,
  tradeReconcileJobDefinition,
  tradeSyncJobDefinition
} from './jobs/tradeJobs'
export {
  createRetrospectService,
  type RetrospectService,
  type RetrospectServiceDeps
} from './application/connectionService'
