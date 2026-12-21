import { describe, expect, it } from 'vitest'

import { agentRoles, allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { rosterCapabilities } from '@platform/ai/product-tools/rosterCapability'
import { toMcpReadTools } from '@platform/ai/product-tools/mcpReadTools'
import { handleGetAgentRoster } from '@platform/agent-hall'
import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools'

const allIntelligenceAgentCapabilities = buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })

const intelligenceAgentCapabilities = rosterCapabilities.map((capability) => ({
  ...capability,
  handlerId: `market-intelligence.${capability.handlerId}`
}))

/**
 * 名册三条守卫（Chief 2026-12-11）：
 * ① 返回里每个角色的数据清单**等于**角色表 `tools` 的集合（不许手抄、不许漏）；
 * ② 返回里不许出现 unknown 一类的占位词，缺就字段缺席；
 * ③ 它是一个**只读**能力，且 MCP 只读层真的会把它映射出去（否则就是「目录里有、会话里没有」的假能力）。
 */

const deps = {
  getAppLanguage: async () => 'zh-CN' as const,
  roles: allAgentRoles,
  catalog: allIntelligenceAgentCapabilities
}

type RosterEntry = {
  agentId: string
  name: string
  enabled: boolean
  canGoOnline: boolean
  data: readonly { tool: string; label: string }[]
  moduleName?: string
  beastAge?: number
  formAge?: number
  heightCm?: number
}

async function roster(agentId?: string): Promise<{
  agents: readonly RosterEntry[]
  caveats: readonly string[]
}> {
  return (await handleGetAgentRoster(agentId === undefined ? {} : { agentId }, deps)) as {
    agents: readonly RosterEntry[]
    caveats: readonly string[]
  }
}

describe('get_agent_roster', () => {
  it('每个角色的数据清单等于角色表 tools 的集合，一个不多一个不少', async () => {
    const { agents, caveats } = await roster()
    expect(caveats.filter((entry) => entry.startsWith('tool-not-in-catalog:'))).toEqual([])
    expect(agents).toHaveLength(allAgentRoles.length)
    for (const role of allAgentRoles) {
      const entry = agents.find((candidate) => candidate.agentId === role.agentId)
      expect(entry, role.agentId).toBeDefined()
      // 清单 = 只读 MCP 工具（tools）+ 内置出网工具（builtinTools），两列各来自角色表，
      // 不手抄第二份：少写一个工具或自己加一个词，这里都红。
      const expected = [...role.tools, ...(role.builtinTools ?? [])].sort()
      expect(entry!.data.map((item) => item.tool).sort(), role.agentId).toEqual(expected)
      for (const item of entry!.data) expect(item.label.trim().length, `${role.agentId}:${item.tool}`).toBeGreaterThan(0)
    }
  })

  it('子鼠那一条完整：11 个只读工具、含跨资产快照，且不出网', async () => {
    const { agents } = await roster('zodiac-rat')
    const rat = agents[0]!
    const tools = rat.data.map((item) => item.tool)
    expect(tools).toHaveLength(11)
    expect(tools).toContain('get_cross_asset_snapshot')
    expect(rat.data.find((item) => item.tool === 'get_cross_asset_snapshot')?.label).toBe('跨资产快照')
    expect(rat.canGoOnline).toBe(false)
    // 2026-12-14 角色表统一改成机构名（cc0b5ff2a：行情观察台/新闻编辑部/情报黑市/合约赌坊…），
    // 这条期望停在旧名「市场状态」，补的是期望不是行为。
    expect(rat.moduleName).toBe('行情观察台')
    expect(rat.beastAge).toBe(720)
    expect(rat.formAge).toBe(34)
    expect(rat.heightCm).toBe(118)
    expect(rat.enabled).toBe(true)
  })

  it('只有铁角与青尾能出网，八只小弟的档位不串', async () => {
    const { agents } = await roster()
    const online = agents.filter((entry) => entry.canGoOnline).map((entry) => entry.agentId).sort()
    // 2026-12-13 加苍鳞·素材（1b8d6319e）：它要抓原文，挂 `web_fetch`/`web_search`，出网是设计要求。
    expect(online).toEqual(['ox-division-fetcher', 'publish-material-canglin', 'zodiac-monkey-fetch'])
  })

  it('缺数据就字段缺席：不写 unknown，也不拿 0 顶', async () => {
    const { agents } = await roster()
    const text = JSON.stringify(agents)
    expect(text).not.toMatch(/unknown/i)
    for (const entry of agents) {
      if (entry.beastAge === undefined) expect(entry.formAge).toBeUndefined()
      if (entry.beastAge !== undefined) expect(entry.beastAge).toBeGreaterThan(0)
      if (entry.heightCm !== undefined) expect(entry.heightCm).toBeGreaterThan(0)
    }
    // 12 只生肖都有结构化身份；写手与小弟没有这些字段，就不出现，而不是给 0。
    const zodiacIds = new Set(agentRoles.map((role) => role.agentId))
    const zodiac = agents.filter((entry) => zodiacIds.has(entry.agentId))
    expect(zodiac).toHaveLength(12)
    for (const entry of zodiac) expect(entry.beastAge).toBeGreaterThan(0)
    const others = agents.filter((entry) => !zodiacIds.has(entry.agentId))
    expect(others.length).toBeGreaterThan(0)
    for (const entry of others) expect(entry.beastAge).toBeUndefined()
  })

  it('未启用的两只是否启用是 false，不是缺失', async () => {
    const { agents } = await roster()
    const disabled = agents.filter((entry) => !entry.enabled).map((entry) => entry.agentId).sort()
    expect(disabled).toEqual(['zodiac-horse', 'zodiac-pig'])
  })

  it('是只读能力，并且真的会进 MCP 只读工具表', () => {
    const capability = intelligenceAgentCapabilities.find((entry) => entry.id === 'get_agent_roster')
    expect(capability?.kind).toBe('read')
    expect(capability?.handlerId).toBe('market-intelligence.get-agent-roster')
    const tools = toMcpReadTools({
      capabilities: intelligenceAgentCapabilities,
      handlerFor: () => async () => ({ state: 'available', agents: [] })
    })
    expect(tools.map((tool) => tool.name)).toContain('get_agent_roster')
    // 写能力一个都不该出现在只读层。
    const writeIds = intelligenceAgentCapabilities
      .filter((entry) => entry.kind !== 'read')
      .map((entry) => entry.id)
    for (const id of writeIds) expect(tools.map((tool) => tool.name)).not.toContain(id)
  })
})
