/**
 * B1：名册只注册一次、平台从同一份名册派生写权限/lead/显示名单（投影不含头像 URL）。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import type { RosterAgent } from './actorRoster'
import { registerActorDeclarations, allActorDeclarations, resetActorDeclarationsForTests } from './actorDeclarations'
import { buildAgentHallProjection, registerAgentHallDutyPort, resetAgentHallDutyPortForTests } from './projection'
import {
  agentHallActorPolicy,
  currentAgentRoster,
  registerAgentRoster,
  resetAgentRosterForTests
} from './rosterRegistry'

const roster = (agents: readonly RosterAgent[]) => ({ list: () => agents })

const leadA: RosterAgent = { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: { 'zh-CN': '甲', 'en-US': 'A' }, order: 2, color: 'blue', avatarUrl: 'file://ignored' }
const leadB: RosterAgent = { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: { 'zh-CN': '乙', 'en-US': 'B' }, order: 1 }
const deputy: RosterAgent = { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', ownerAgentId: 'lead-a', title: { 'zh-CN': '小甲', 'en-US': 'Deputy A' }, order: 3 }

beforeEach(() => {
  resetAgentRosterForTests()
  resetAgentHallDutyPortForTests()
  resetActorDeclarationsForTests()
})

describe('名册注册与派生', () => {
  it('只注册一次：第二次直接抛', () => {
    registerAgentRoster(roster([leadA]))
    expect(() => registerAgentRoster(roster([leadB]))).toThrow(/already registered/u)
    expect(currentAgentRoster()?.list()).toHaveLength(1)
  })

  it('写权限/lead/小弟归属全部从同一份名册派生（假名单即可，不需要产品）', () => {
    registerAgentRoster(roster([leadA, leadB, deputy]))
    const policy = agentHallActorPolicy()
    expect(policy.leadActorKeys).toEqual(['lead-b', 'lead-a'])
    expect(policy.leadOf('deputy-a')).toBe('lead-a')
    expect(policy.isWritable('deputy-a')).toBe(true)
    expect(policy.isWritable('chief')).toBe(true)
    expect(policy.isWritable('stranger')).toBe(false)
  })

  it('未注册名册：只认固定角色、0 个 lead（不编名单）', () => {
    const policy = agentHallActorPolicy()
    expect(policy.rosterMissing).toBe(true)
    expect(policy.leadActorKeys).toEqual([])
    expect(policy.isWritable('chief')).toBe(true)
    expect(policy.isWritable('lead-a')).toBe(false)
  })
})

describe('agentHall.projection', () => {
  it('形状 { roster, declarations, duty }，且 roster 不含头像 URL', () => {
    registerAgentRoster(roster([leadA, deputy]))
    registerActorDeclarations([
      {
        actorKey: 'lead-a',
        enabled: true,
        payloadSchemaVersion: 1,
        payload: { fields: [{ name: 'note', records: '记一句备注', whenMissing: 'empty', visible: true, labelKeys: ['k.label'] }] },
        writePoints: ['W1'],
        eventKinds: ['work'],
        titleKeys: ['title.key'],
        detailRef: ['run'],
        explicitlyExcluded: 'no'
      }
    ])
    const projection = buildAgentHallProjection()
    expect(projection.roster).toEqual([
      { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: { 'zh-CN': '甲', 'en-US': 'A' }, color: 'blue', order: 2 },
      { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', ownerAgentId: 'lead-a', title: { 'zh-CN': '小甲', 'en-US': 'Deputy A' }, order: 3 }
    ])
    expect('avatarUrl' in projection.roster[0]!).toBe(false)
    expect(allActorDeclarations()).toHaveLength(1)
    expect(projection.declarations[0]).toMatchObject({ actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'] })
    expect(projection.declarations[0]!.payload.fields[0]).toEqual({ name: 'note', visible: true, labelKeys: ['k.label'] })
    expect(projection.duty).toBeNull()
  })

  it('duty 由平台端口给（没注册＝null，不编数）', () => {
    registerAgentHallDutyPort({ read: () => ({ today: 3, lastAt: '2026-12-17T10:00:00.000Z', failed: 1 }) })
    expect(buildAgentHallProjection().duty).toEqual({ today: 3, lastAt: '2026-12-17T10:00:00.000Z', failed: 1 })
  })
})
