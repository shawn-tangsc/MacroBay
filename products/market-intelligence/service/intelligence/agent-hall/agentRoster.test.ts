/**
 * 名册投影的判据（H 阶段）：
 *  - 12 个主代理人（lead）与旧 `zodiacActorKeys` 逐项相等——殿的 12 格口径不许因为换来源而变；
 *  - 写手/小弟是 deputy，且 `ownerAgentId` 指向名册里存在的 lead（归并唯一推导靠它）；
 *  - 固定角色不在名册里（由通用层 `AGENT_HALL_FIXED_ROLES` 认）。
 */
import { describe, expect, it } from 'vitest'

import { AGENT_HALL_FIXED_ROLES, createWorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'

import { zodiacActorKeys } from '../../../contracts/workLog'
import { agentRoles } from '../../../contracts/agentRoles'
import { marketIntelligenceAgentRoster } from './agentRoster'

const policy = createWorkLogActorPolicy(marketIntelligenceAgentRoster)

describe('产品名册投影', () => {
  it('12 格口径与旧表逐项相等（换来源不许换顺序或成员）', () => {
    expect([...policy.leadActorKeys].sort()).toEqual([...zodiacActorKeys].sort())
    expect(policy.leadActorKeys).toHaveLength(12)
    expect(policy.leadActorKeys).toEqual(agentRoles.map((role) => role.agentId))
  })

  it('写手与小弟都是 deputy，且主人存在（归并得出主代理人）', () => {
    const fixed = new Set<string>(AGENT_HALL_FIXED_ROLES)
    const deputies = policy.writableActorKeys.filter((id) => !policy.leadActorKeys.includes(id) && !fixed.has(id))
    expect(deputies.length).toBeGreaterThan(0)
    for (const id of deputies) {
      expect(policy.leadOf(id), id).toBeDefined()
      expect(policy.leadActorKeys).toContain(policy.leadOf(id))
    }
  })

  it('固定角色由通用层认，不在名册里重复', () => {
    const ids = marketIntelligenceAgentRoster.list().map((agent) => agent.agentId)
    for (const fixedId of AGENT_HALL_FIXED_ROLES) {
      expect(ids).not.toContain(fixedId)
      expect(policy.isWritable(fixedId)).toBe(true)
    }
  })
})
