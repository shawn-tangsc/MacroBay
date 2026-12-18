import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { AGENT_HALL_FIXED_ROLES, createWorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'
import {
  capabilityRegistryAgentRoster, capabilityRegistryDeclarations, rosterAgentsFromCapabilityRegistry
} from '@platform/agent-hall/contracts/capabilityRoster'
import { buildAgentHallProjection } from '@platform/agent-hall/contracts/projection'
import {
  currentAgentRoster, resetAgentRosterForTests
} from '@platform/agent-hall/contracts/rosterRegistry'
import { resetAgentHallReadPortsForTests } from '@platform/agent-hall/contracts/readPorts'
import { resetHallRecordVerdictPortForTests } from '@platform/agent-hall/contracts/verdict'
import { resetAgentHallCopyPortForTests } from '@platform/agent-hall/contracts/copy'
import { resetAgentDirectoryForTests } from '@platform/agent-hall/contracts/actorDirectory'

import { ensureProductAgentHallPorts } from './registerProductAgentHallPorts'
import { marketIntelligenceAgentRoster } from './agentRoster'
import { createWorkLogStore } from '../store/workLogStore'

/**
 * C3 显示侧提前：殿显示的岗位名册只来自能力注册表（期望的 lead / capability 集合从生成注册表
 * 的声明派生，不手写包名或 id），写校验仍用产品旧表（其余 10 只可写可读）。
 */
describe('C3 display roster comes from the capability registry', () => {
  it('display roster leads and capabilities match the generated registry declarations', () => {
    const registryLeadIds = capabilityRegistryDeclarations.flatMap((entry) =>
      entry.declaration.agents.filter((agent) => agent.role === 'lead').map((agent) => agent.id))
    const registryAgentIds = new Set(capabilityRegistryDeclarations.flatMap((entry) =>
      entry.declaration.agents.map((agent) => agent.id)))
    const registryCapabilityIds = capabilityRegistryDeclarations.map((entry) => entry.id)
    const agents = capabilityRegistryAgentRoster.list()
    const policy = createWorkLogActorPolicy(capabilityRegistryAgentRoster)
    expect(registryLeadIds.length).toBeGreaterThan(0)
    expect(new Set(policy.leadActorKeys)).toEqual(new Set(registryLeadIds))
    expect(policy.leadActorKeys).toHaveLength(registryLeadIds.length)
    expect(new Set(agents.map((agent) => agent.capabilityId))).toEqual(new Set(registryCapabilityIds))
    expect(new Set(agents.filter((agent) => agent.role === 'lead').map((agent) => agent.agentId)))
      .toEqual(new Set(registryLeadIds))
    for (const agent of agents) expect(registryAgentIds.has(agent.agentId), agent.agentId).toBe(true)
    // 现有两包的展示元数据未变。
    expect(agents.find((agent) => agent.agentId === 'zodiac-ox')?.roleTitle)
      .toEqual({ 'zh-CN': '事件监听台', 'en-US': 'Event desk' })
    expect(agents.find((agent) => agent.agentId === 'zodiac-snake')?.roleTitle)
      .toEqual({ 'zh-CN': '新闻编辑部', 'en-US': 'Newsroom' })
    for (const deputy of ['ox-division-fetcher', 'ox-division-checker', 'publish-writer-bailin']) {
      const role = agents.find((agent) => agent.agentId === deputy)
      expect(role?.role).toBe('deputy')
      expect(policy.leadOf(deputy)).toMatch(/^zodiac-(ox|snake)$/u)
    }
    // 没进注册表的角色（例如子鼠）不在显示名册里，也不会因为产品旧表仍在就有格。
    const displayIds = new Set(agents.map((agent) => agent.agentId))
    for (const legacy of marketIntelligenceAgentRoster.list()) {
      if (registryAgentIds.has(legacy.agentId)) continue
      expect(displayIds.has(legacy.agentId), legacy.agentId).toBe(false)
    }
    expect(displayIds.has('zodiac-rat')).toBe(false)
    expect(policy.leadActorKeys).not.toContain('zodiac-rat')
  })

  it('adding one capability entry to the registry automatically adds one lead slot', () => {
    const synthetic = rosterAgentsFromCapabilityRegistry([
      {
        id: 'new-capability',
        declaration: {
          agents: [{
            id: 'new-lead', role: 'lead',
            title: { 'zh-CN': '新岗位', 'en-US': 'New role' },
            roleTitle: { 'zh-CN': '新能力', 'en-US': 'New capability' },
            color: 'blue', order: 300
          }]
        }
      }
    ])
    expect(synthetic.map((agent) => agent.agentId)).toEqual(['new-lead'])
    const policy = createWorkLogActorPolicy({ list: () => synthetic })
    expect(policy.leadActorKeys).toEqual(['new-lead'])
    expect(synthetic[0]?.capabilityId).toBe('new-capability')
  })

  it('product hall projection registers the registry roster, fixed roles unchanged', () => {
    const registryLeadIds = capabilityRegistryDeclarations.flatMap((entry) =>
      entry.declaration.agents.filter((agent) => agent.role === 'lead').map((agent) => agent.id))
    resetAgentRosterForTests()
    resetAgentHallReadPortsForTests()
    resetHallRecordVerdictPortForTests()
    resetAgentHallCopyPortForTests()
    resetAgentDirectoryForTests()
    const store = {
      list: () => ({ items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }),
      detail: () => ({ workKey: 'w', items: [], bodyState: 'ok' as const }),
      statusSummary: () => [],
      completeness: () => ({ cutoff: 'x', historical: 0, byActor: [] })
    }
    ensureProductAgentHallPorts(store)
    expect(currentAgentRoster()).toBe(capabilityRegistryAgentRoster)
    const projection = buildAgentHallProjection()
    const projectionLeads = projection.roster
      .filter((entry) => entry.role === 'lead')
      .map((entry) => entry.agentId)
    expect(new Set(projectionLeads)).toEqual(new Set(registryLeadIds))
    expect(projectionLeads).toHaveLength(registryLeadIds.length)
    expect(projectionLeads).toEqual(createWorkLogActorPolicy(capabilityRegistryAgentRoster).leadActorKeys)
    expect(projection.fixedRoles.map((entry) => entry.agentId)).toEqual([...AGENT_HALL_FIXED_ROLES])
    // 记录名字表另走一份不占格的数据：其余 10 只仍在表里，但不进岗位格。
    const rat = projection.directory?.find((entry) => entry.agentId === 'zodiac-rat')
    expect(rat?.title).toEqual({ 'zh-CN': '子鼠', 'en-US': 'Rat' })
    expect(rat?.roleTitle).toEqual({ 'zh-CN': '行情观察台', 'en-US': 'Market watch' })
    expect(projection.directory?.some((entry) => entry.agentId === 'zodiac-ox')).toBe(true)
  })

  it('write policy keeps the product old roster: the other ten can still write and read', () => {
    const writePolicy = createWorkLogActorPolicy(marketIntelligenceAgentRoster)
    expect(writePolicy.leadActorKeys).toHaveLength(12)
    for (const actorKey of ['zodiac-rat', 'zodiac-monkey', 'zodiac-tiger', 'zodiac-goat', 'zodiac-dragon', 'zodiac-rabbit', 'zodiac-rooster', 'zodiac-dog', 'zodiac-horse', 'zodiac-pig']) {
      expect(writePolicy.isWritable(actorKey), actorKey).toBe(true)
    }
    // 真实写读一次：不在显示名册里的老鼠仍可 recordWork/读回。
    const database = new DatabaseSync(':memory:')
    try {
      const store = createWorkLogStore(database)
      const appended = store.appendWorkLog({
        workKey: 'run:legacy-rat-1', revision: 1, actorKey: 'zodiac-rat',
        eventKind: 'work', status: 'running',
        occurredAt: '2026-12-18T05:00:00.000Z', recordedAt: '2026-12-18T05:00:00.000Z',
        titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
        titleParams: { slot: 'asia' }, detailRef: {},
        payload: { band: 'risk-off' }, moduleId: 'market-state'
      } as never)
      expect(appended.seq).toBeGreaterThan(0)
      expect(store.detail('run:legacy-rat-1').items).toHaveLength(1)
      expect(store.list({ reportableOnly: false, includeUnproductive: true }).items.some((item) => item.workKey === 'run:legacy-rat-1')).toBe(true)
    } finally {
      database.close()
    }
  })
})
