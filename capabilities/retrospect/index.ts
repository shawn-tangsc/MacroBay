/**
 * retrospect（午马 · 复盘台）能力包的公开入口。
 *
 * 占位期只转出声明（Chief 2026-12-19）：复盘功能还没实现，运行时读口等实现落地后从这里加；
 * 将来要给渲染层组件就走 `ui/index.ts`，**本入口不许导出 `.tsx` / CSS**。
 */
export { retrospectCapabilityManifest } from './capability.manifest'
export type { RetrospectAgentDeclaration, RetrospectCapabilityManifest } from './capability.manifest'
export { RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations } from './agents/roles'

export { retrospectAgentRoles } from './agents/roles'

export { retrospectActorDeclaration } from './contracts/workLogActorDeclaration'
