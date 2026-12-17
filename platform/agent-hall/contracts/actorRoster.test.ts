/**
 * 名册端口的判据：谁能写、谁是 12 格口径、小弟归并到谁、没注入名册时怎么退化。
 *
 * 这几条各有一个反向可能，所以都写成可跑红的行为断言：
 *  - 把「可写」写成只认 lead → 小弟写不进（今天的老毛病）；
 *  - 把「12 格」写成名册全体 → 小弟也占格；
 *  - 名册缺失时编一份默认名单 → 殿上凭空多出角色。
 */
import { describe, expect, it } from 'vitest'

import { AGENT_HALL_FIXED_ROLES, AGENT_HALL_DIAGNOSTICS, createWorkLogActorPolicy, type RosterAgent } from './actorRoster'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })

function agent(agentId: string, role: RosterAgent['role'], order: number, ownerAgentId?: string): RosterAgent {
  return {
    agentId,
    capabilityId: 'cap-macro',
    role,
    ...(ownerAgentId === undefined ? {} : { ownerAgentId }),
    title: text(agentId),
    order
  }
}

const ROSTER: readonly RosterAgent[] = [
  agent('lead-a', 'lead', 2),
  agent('lead-b', 'lead', 1),
  agent('deputy-a1', 'deputy', 3, 'lead-a'),
  agent('deputy-a2', 'deputy', 4, 'lead-a'),
  agent('deputy-bad', 'deputy', 5, 'lead-missing')
]

describe('createWorkLogActorPolicy', () => {
  it('可写 = 名册全体 + 固定角色（小弟必须写得出）', () => {
    const policy = createWorkLogActorPolicy({ list: () => ROSTER })
    for (const id of ['lead-a', 'lead-b', 'deputy-a1', 'deputy-a2']) expect(policy.isWritable(id)).toBe(true)
    for (const id of AGENT_HALL_FIXED_ROLES) expect(policy.isWritable(id)).toBe(true)
    expect(policy.isWritable('nobody')).toBe(false)
    expect(policy.rosterMissing).toBe(false)
  })

  it('12 格口径只认 lead，并按 order 排（不是名册顺序）', () => {
    const policy = createWorkLogActorPolicy({ list: () => ROSTER })
    expect([...policy.leadActorKeys]).toEqual(['lead-b', 'lead-a'])
    for (const deputy of ['deputy-a1', 'deputy-a2']) expect(policy.leadActorKeys).not.toContain(deputy)
  })

  it('小弟归并到所属 lead；主人不存在就不猜（undefined）', () => {
    const policy = createWorkLogActorPolicy({ list: () => ROSTER })
    expect(policy.leadOf('deputy-a1')).toBe('lead-a')
    expect(policy.leadOf('deputy-a2')).toBe('lead-a')
    expect(policy.leadOf('deputy-bad')).toBeUndefined()
    expect(policy.leadOf('lead-a')).toBeUndefined()
  })

  it('没注入名册：只认固定角色、0 格、标 rosterMissing（不编名单）', () => {
    for (const roster of [undefined, null]) {
      const policy = createWorkLogActorPolicy(roster)
      expect(policy.rosterMissing).toBe(true)
      expect(policy.leadActorKeys).toEqual([])
      for (const id of AGENT_HALL_FIXED_ROLES) expect(policy.isWritable(id)).toBe(true)
      expect(policy.isWritable('zodiac-rat')).toBe(false)
    }
  })

  it('诊断事件名固定（两个「缺失」与一个「读不到」不许混成一个）', () => {
    expect(AGENT_HALL_DIAGNOSTICS.rosterMissing).toBe('agent-hall.roster-missing')
    expect(AGENT_HALL_DIAGNOSTICS.actorDeclarationMissing).toBe('agent-hall.actor-declaration-missing')
    expect(AGENT_HALL_DIAGNOSTICS.detailProjectionFailed).toBe('agent-hall.detail-projection-failed')
  })
})
