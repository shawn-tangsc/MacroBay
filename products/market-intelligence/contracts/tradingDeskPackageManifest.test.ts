import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { tradingDeskCapabilityManifest } from '@capabilities/trading-desk'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * trading-desk 包声明与产品角色表的**漂移守卫**（占位包，Chief 2026-12-19 派）。
 *
 * 本包还没实现、没启用；C3 之前写校验名册仍读产品 `contracts/agentRoles.ts`，本包 `agents`
 * 只是声明。两边一旦漂移立刻红，避免 manifest 只是纸上另一套角色。产品角色表这轮不删
 * （Chief 口径：双轨、C3 才切注册表）。
 */
const PIG = 'zodiac-pig'

describe('trading-desk 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是亥猪一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === PIG || role.ownerAgentId === PIG)
      .map((role) => role.agentId)
      .sort()
    const declared = tradingDeskCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([PIG])
  })

  it('亥猪是唯一 lead，显示元数据与产品表逐项一致', () => {
    const leads = tradingDeskCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([PIG])
    expect(tradingDeskCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === PIG)
    expect(role?.title).toContain('亥猪')
    expect(role?.moduleName).toBe('交易厅')
    const agent = tradingDeskCapabilityManifest.agents[0]
    expect(agent?.roleTitle).toEqual({ 'zh-CN': '交易厅', 'en-US': 'Trading floor' })
    expect(agent?.color).toBe(role?.color)
    expect(agent?.order).toBe(Number(role?.order))
  })

  it('id、版本、名、summary、依赖齐全', () => {
    expect(tradingDeskCapabilityManifest.id).toBe('trading-desk')
    expect(tradingDeskCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(tradingDeskCapabilityManifest.name['zh-CN']).toBe('交易厅')
    expect(tradingDeskCapabilityManifest.name['en-US']).toBe('Trading floor')
    expect(tradingDeskCapabilityManifest.summary['zh-CN'].length).toBeGreaterThan(0)
    expect(tradingDeskCapabilityManifest.summary['en-US'].length).toBeGreaterThan(0)
    expect(tradingDeskCapabilityManifest.dependsOn).toEqual([])
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${PIG}'`)
  })

  it('交易技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/trading-desk/skills/market-trading/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('market-trading-skill-v1')).toBe('@capabilities/trading-desk/skills/market-trading')
    expect(existsSync(join(root, 'products/market-intelligence/agents/skills/market-trading'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(tradingDeskCapabilityManifest)).not.toContain('market-intelligence')
  })
})
