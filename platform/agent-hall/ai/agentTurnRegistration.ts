/**
 * AI 轮次端口的装配注册：把角色表（actorId → 角色键）注入平台适配器，
 * 由平台在启动时注册一次。角色数据由调用方按当前装配提供，平台不 import 产品/能力。
 */
import { configureAgentTurn, type AgentTurnPort } from './agentTurn'
import { createAgentTurnPort, type AgentTurnPortDeps } from './turnPort'

export type AgentTurnRoleKeyRow = Readonly<{ agentId: string; zodiacKey: string }>

/** 用角色表构造轮次端口；缺省走平台真实运行时，测试可注入 resolveRuntime。 */
export function createAgentTurnPortForRoles(
  roles: readonly AgentTurnRoleKeyRow[],
  deps: Omit<AgentTurnPortDeps, 'roleKeyOf'> = {}
): AgentTurnPort {
  return createAgentTurnPort({
    ...deps,
    roleKeyOf: (actorId) => roles.find((entry) => entry.agentId === actorId)?.zodiacKey ?? actorId
  })
}

/** 装配期注册一次（纯内存写）；角色键映射来自调用方给出的角色表。 */
export function registerAgentTurnForRoles(roles: readonly AgentTurnRoleKeyRow[]): void {
  configureAgentTurn(createAgentTurnPortForRoles(roles))
}
