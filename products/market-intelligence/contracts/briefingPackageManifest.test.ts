import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { briefingCapabilityManifest } from '@capabilities/briefing'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * briefing 包声明与产品角色表的**漂移守卫**（S8，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红，
 * 避免 manifest 只是纸上另一套角色。产品角色表这轮不删（Chief 口径：双轨、C3 才切注册表）。
 */
const RABBIT = 'zodiac-rabbit'
const ROOT = join(import.meta.dirname, '../../..')

describe('briefing 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是卯兔一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === RABBIT || role.ownerAgentId === RABBIT)
      .map((role) => role.agentId)
      .sort()
    const declared = briefingCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([RABBIT])
  })

  it('卯兔是唯一 lead，显示字段与产品表逐项一致，技能映射到本包技能目录', () => {
    const leads = briefingCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([RABBIT])
    expect(briefingCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === RABBIT)!
    const declaration = briefingCapabilityManifest.agents[0]!
    expect(declaration.title).toEqual({ 'zh-CN': role.zh, 'en-US': role.en })
    expect(declaration.color).toBe(role.color)
    expect(declaration.order).toBe(Number(role.order))
    expect(declaration.roleTitle).toEqual({ 'zh-CN': '日报社', 'en-US': 'Daily briefing' })
    expect(declaration.skills?.map((skill) => `${skill}-skill-v1`)).toEqual([...role.skillIds])
  })

  it('id、版本、名、依赖齐全', () => {
    expect(briefingCapabilityManifest.id).toBe('briefing')
    expect(briefingCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(briefingCapabilityManifest.name['zh-CN']).toBe('日报社')
    expect(briefingCapabilityManifest.name['en-US']).toBe('Daily briefing')
    expect(briefingCapabilityManifest.dependsOn).toEqual([])
  })

  it('settings 声明指向包内真实组件，非源项类设置不写 sources', () => {
    const settings = briefingCapabilityManifest.settings
    expect(settings.map((setting) => setting.id)).toEqual(['daily-briefing'])
    const [setting] = settings
    expect(setting?.title).toEqual({ 'zh-CN': '日报设置', 'en-US': 'Brief settings' })
    expect(setting?.sources).toBeUndefined()
    expect(setting?.component).toBe('./settings/DailyBriefingSettingsPanel.tsx')
    const component = join(ROOT, 'capabilities/briefing', setting!.component)
    expect(existsSync(component)).toBe(true)
    // 校验只查文件存在，不查导出名：这里把「ui/index.ts 转出的就是它」钉住。
    expect(readFileSync(component, 'utf8')).toContain('export function DailyBriefingSettingsPanel')
    const ui = readFileSync(join(ROOT, 'capabilities/briefing/ui/index.ts'), 'utf8')
    expect(ui).toContain('DailyBriefingSettingsPanel')
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${RABBIT}'`)
  })

  it('卯兔技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const skill = join(ROOT, 'capabilities/briefing/skills/daily-briefing/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('daily-briefing-skill-v1')).toBe('@capabilities/briefing/skills/daily-briefing')
    expect(existsSync(join(ROOT, 'products/market-intelligence/agents/skills/daily-briefing'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(briefingCapabilityManifest)).not.toContain('market-intelligence')
  })
})
