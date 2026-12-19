/**
 * trading-desk（亥猪 · 交易厅）能力包的公开入口。
 *
 * 占位期只转出声明（Chief 2026-12-19）：交易功能还没实现，运行时读口等实现落地后从这里加；
 * 将来要给渲染层组件就走 `ui/index.ts`，**本入口不许导出 `.tsx` / CSS**。
 */
export { tradingDeskCapabilityManifest } from './capability.manifest'
export type { TradingDeskAgentDeclaration, TradingDeskCapabilityManifest } from './capability.manifest'
export { TRADING_DESK_PIG_AGENT_ID, tradingDeskAgentDeclarations } from './agents/roles'

export { tradingDeskAgentRoles } from './agents/roles'

export { tradingDeskActorDeclaration } from './contracts/workLogActorDeclaration'
