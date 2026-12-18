import type { RosterAgent } from '@platform/agent-hall/contracts/actorRoster'
import type { AgentDirectoryEntry } from '@platform/agent-hall/contracts/actorDirectory'
import {
  currentAgentDirectory, registerAgentDirectory
} from '@platform/agent-hall/contracts/actorDirectory'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'

import { marketIntelligenceAgentRoster } from './agentRoster'

function entryOf(agent: RosterAgent): AgentDirectoryEntry {
  return Object.freeze({
    agentId: agent.agentId,
    title: agent.title,
    ...(agent.roleTitle === undefined ? {} : { roleTitle: agent.roleTitle }),
    ...(agent.color === undefined ? {} : { color: agent.color }),
    ...(agent.ownerAgentId === undefined ? {} : { ownerAgentId: agent.ownerAgentId }),
    order: agent.order
  })
}

/**
 * 记录取名/取色的名字表：覆盖能力注册表里的 lead/deputy + 产品旧表其余 10 只（及其 deputy）。
 * 旧表另外保留为写校验名册；显示岗位格仍只取投影 `roster` 的 lead（`capabilityRegistryAgentRoster`）。
 */
function buildProductActorDirectory(): readonly AgentDirectoryEntry[] {
  const byId = new Map<string, AgentDirectoryEntry>()
  for (const agent of marketIntelligenceAgentRoster.list()) byId.set(agent.agentId, entryOf(agent))
  for (const agent of capabilityRegistryAgentRoster.list()) byId.set(agent.agentId, entryOf(agent))
  return Object.freeze([...byId.values()].sort((left, right) =>
    (left.order ?? 0) - (right.order ?? 0) || left.agentId.localeCompare(right.agentId)))
}

export const marketIntelligenceActorDirectory: readonly AgentDirectoryEntry[] = buildProductActorDirectory()

export function ensureProductActorDirectory(): void {
  if (currentAgentDirectory() !== undefined) return
  registerAgentDirectory({ list: () => marketIntelligenceActorDirectory })
}
