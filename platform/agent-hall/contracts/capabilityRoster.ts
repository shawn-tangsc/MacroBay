import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { capabilityRegistry } from '@capabilities/generated/capabilityRegistry'

import type { AgentRosterPort, RosterAgent } from './actorRoster'

/** 生成注册表里一项的最小显示形状（也接受测试注入的合成注册表）。 */
export type CapabilityRosterEntry = Readonly<{
  id: string
  declaration: Readonly<{ agents: readonly CapabilityAgentDeclaration[] }>
}>

/** 生成注册表里的声明条目原样：显示名册的唯一输入，守卫由它派生期望的 lead / capability 集合。 */
export const capabilityRegistryDeclarations: readonly CapabilityRosterEntry[] = capabilityRegistry

/**
 * 显示名册的唯一来源：`capabilities/generated/capabilityRegistry.ts` 的声明。
 *
 * - 只列注册表里有的能力包（当前 event-watch / we-media）的 agents；没有 manifest 的目录不出现；
 * - `lead` 进殿的岗位格，`deputy` 在册但不占格（归并关系靠 `ownerAgentId`）；
 * - 固定角色仍由平台 `AGENT_HALL_FIXED_ROLES` / `PLATFORM_ROLES` 追加，不走这里；
 * - 显示名/岗位名/颜色/顺序取 manifest 的 `title`/`roleTitle`/`color`/`order`；
 *   没填时退回 agent id（不编一个名字）。
 */
export function rosterAgentsFromCapabilityRegistry(
  entries: readonly CapabilityRosterEntry[] = capabilityRegistry
): readonly RosterAgent[] {
  const agents: RosterAgent[] = []
  let index = 0
  for (const entry of entries) {
    for (const agent of entry.declaration.agents) {
      const title = agent.title ?? { 'zh-CN': agent.id, 'en-US': agent.id }
      agents.push(Object.freeze({
        agentId: agent.id,
        capabilityId: entry.id,
        role: agent.role,
        ...(agent.owner === undefined ? {} : { ownerAgentId: agent.owner }),
        title: Object.freeze({ 'zh-CN': title['zh-CN'], 'en-US': title['en-US'] }),
        ...(agent.roleTitle === undefined ? {} : {
          roleTitle: Object.freeze({
            'zh-CN': agent.roleTitle['zh-CN'],
            'en-US': agent.roleTitle['en-US']
          })
        }),
        ...(agent.color === undefined ? {} : { color: agent.color }),
        order: agent.order ?? 10_000 + index
      }))
      index += 1
    }
  }
  return Object.freeze(agents.sort((left, right) =>
    left.order - right.order || left.agentId.localeCompare(right.agentId)))
}

/** 当前生成注册表构造的显示名册（不含固定角色）。 */
export const capabilityRegistryAgentRoster: AgentRosterPort = Object.freeze({
  list: () => rosterAgentsFromCapabilityRegistry(capabilityRegistry)
})
