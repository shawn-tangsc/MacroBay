import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { AGENT_HALL_FIXED_ROLES, createWorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'
import {
  capabilityRegistryAgentRoster, rosterAgentsFromCapabilityRegistry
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
 * C3 显示侧提前：殿显示的岗位名册只来自能力注册表（当前只有 event-watch / we-media 两包），
 * 写校验仍用产品旧表（其余 10 只可写可读）。
 */
describe('C3 display roster comes from the capability registry', () => {
  it('current registry yields exactly the two leads 丑牛 / 巳蛇; deputies stay in roster but not slots', () => {
    const agents = capabilityRegistryAgentRoster.list()
    const policy = createWorkLogActorPolicy(capabilityRegistryAgentRoster)
    expect(policy.leadActorKeys).toEqual(['zodiac-ox', 'zodiac-snake'])
    expect(new Set(agents.map((agent) => agent.capabilityId))).toEqual(new Set(['event-watch', 'we-media']))
    expect(agents.filter((agent) => agent.role === 'lead').map((agent) => agent.title['zh-CN']))
      .toEqual(['丑牛', '巳蛇'])
    expect(agents.find((agent) => agent.agentId === 'zodiac-ox')?.roleTitle)
      .toEqual({ 'zh-CN': '事件监听台', 'en-US': 'Event desk' })
    expect(agents.find((agent) => agent.agentId === 'zodiac-snake')?.roleTitle)
      .toEqual({ 'zh-CN': '新闻编辑部', 'en-US': 'Newsroom' })
    for (const deputy of ['ox-division-fetcher', 'ox-division-checker', 'publish-writer-bailin']) {
      const role = agents.find((agent) => agent.agentId === deputy)
      expect(role?.role).toBe('deputy')
      expect(policy.leadOf(deputy)).toMatch(/^zodiac-(ox|snake)$/u)
    }
    // 其余 10 只不在显示名册里，也绝不会因为产品旧表仍在就有格。
    for (const other of ['zodiac-rat', 'zodiac-monkey', 'zodiac-tiger', 'zodiac-goat']) {
      expect(agents.map((agent) => agent.agentId)).not.toContain(other)
    }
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
    expect(projection.roster.filter((entry) => entry.role === 'lead').map((entry) => entry.agentId))
      .toEqual(['zodiac-ox', 'zodiac-snake'])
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
