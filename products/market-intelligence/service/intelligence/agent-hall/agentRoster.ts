/**
 * 产品侧的名册实现（H 阶段）：把现有角色表投影成通用层要的 `AgentRosterPort`。
 *
 * 口径：
 *  - `agentRoles`（12 只）是**主代理人**：只有它们进殿的 12 格；
 *  - 写手与小弟（`writerRoles` / `deputyRoles`）是 `deputy`，`ownerAgentId` 指向主人；
 *  - 固定角色（`chief`）由通用层自己认，不在这里出现。
 *
 * 这里只做投影，不新增任何角色表：名单的唯一真源仍是 `contracts/agentRoles.ts`。
 */
import type { AgentRosterPort, RosterAgent } from '@platform/agent-hall/contracts/actorRoster'

import { agentRoles, allAgentRoles, type AgentRole } from '../../../contracts/agentRoles'

const LEAD_IDS: ReadonlySet<string> = new Set(agentRoles.map((role) => role.agentId))

function toRosterAgent(role: AgentRole): RosterAgent {
  const lead = LEAD_IDS.has(role.agentId)
  return Object.freeze({
    agentId: role.agentId,
    // H 阶段还没有能力包，先统一挂在产品名下；C7 换成能力 id。
    capabilityId: role.moduleName ?? 'market-intelligence',
    role: lead ? 'lead' : 'deputy',
    ...(role.ownerAgentId === undefined ? {} : { ownerAgentId: role.ownerAgentId }),
    title: Object.freeze({ 'zh-CN': role.zh, 'en-US': role.en }),
    ...(role.color === undefined ? {} : { color: role.color }),
    order: Number(role.order)
  })
}

/** 进程内唯一的一份名册投影（纯数据，不含状态）。 */
export const marketIntelligenceAgentRoster: AgentRosterPort = Object.freeze({
  list: () => allAgentRoles.map(toRosterAgent)
})
