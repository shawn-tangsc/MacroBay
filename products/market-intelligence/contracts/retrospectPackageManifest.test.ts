import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { retrospectCapabilityManifest } from '@capabilities/retrospect'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * retrospect 包声明与产品角色表的**漂移守卫**（占位包，Chief 2026-12-19 派）。
 *
 * 本包还没实现、没启用；C3 之前写校验名册仍读产品 `contracts/agentRoles.ts`，本包 `agents`
 * 只是声明。两边一旦漂移立刻红，避免 manifest 只是纸上另一套角色。产品角色表这轮不删
 * （Chief 口径：双轨、C3 才切注册表）。
 */
const HORSE = 'zodiac-horse'

describe('retrospect 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是午马一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === HORSE || role.ownerAgentId === HORSE)
      .map((role) => role.agentId)
      .sort()
    const declared = retrospectCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([HORSE])
  })

  it('午马是唯一 lead，显示元数据与产品表逐项一致', () => {
    const leads = retrospectCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([HORSE])
    expect(retrospectCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === HORSE)
    expect(role?.title).toContain('午马')
    expect(role?.moduleName).toBe('复盘台')
    const agent = retrospectCapabilityManifest.agents[0]
    expect(agent?.roleTitle).toEqual({ 'zh-CN': '复盘台', 'en-US': 'Review desk' })
    expect(agent?.color).toBe(role?.color)
    expect(agent?.order).toBe(Number(role?.order))
  })

  it('id、版本、名、summary、依赖齐全', () => {
    expect(retrospectCapabilityManifest.id).toBe('retrospect')
    expect(retrospectCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(retrospectCapabilityManifest.name['zh-CN']).toBe('复盘台')
    expect(retrospectCapabilityManifest.name['en-US']).toBe('Review desk')
    expect(retrospectCapabilityManifest.summary['zh-CN'].length).toBeGreaterThan(0)
    expect(retrospectCapabilityManifest.summary['en-US'].length).toBeGreaterThan(0)
    expect(retrospectCapabilityManifest.dependsOn).toEqual([])
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${HORSE}'`)
  })

  it('复盘技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/retrospect/skills/daily-review/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('daily-review-skill-v1')).toBe('@capabilities/retrospect/skills/daily-review')
    expect(existsSync(join(root, 'products/market-intelligence/agents/skills/daily-review'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(retrospectCapabilityManifest)).not.toContain('market-intelligence')
  })
})
