import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { macroResearchCapabilityManifest } from '@capabilities/macro-research'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * macro-research 包声明与产品角色表的**漂移守卫**（W3 第⑦层，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红。
 */
const DRAGON = 'zodiac-dragon'
const ROOT = join(import.meta.dirname, '../../..')

describe('macro-research 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是辰龙一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === DRAGON || role.ownerAgentId === DRAGON)
      .map((role) => role.agentId)
      .sort()
    const declared = macroResearchCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([DRAGON])
  })

  it('辰龙是唯一 lead，显示字段与产品表逐项一致，技能映射到本包技能目录', () => {
    const leads = macroResearchCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([DRAGON])
    expect(macroResearchCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === DRAGON)!
    const declaration = macroResearchCapabilityManifest.agents[0]!
    expect(declaration.title).toEqual({ 'zh-CN': role.zh, 'en-US': role.en })
    expect(declaration.color).toBe(role.color)
    expect(declaration.order).toBe(Number(role.order))
    expect(declaration.roleTitle).toEqual({ 'zh-CN': '宏观研究所', 'en-US': 'Macro research' })
    expect(declaration.skills?.map((skill) => `${skill}-skill-v1`)).toEqual([...role.skillIds])
  })

  it('id、版本、名齐全', () => {
    expect(macroResearchCapabilityManifest.id).toBe('macro-research')
    expect(macroResearchCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(macroResearchCapabilityManifest.name['zh-CN']).toBe('宏观研究所')
    expect(macroResearchCapabilityManifest.name['en-US']).toBe('Macro research')
  })

  it('settings 声明指向包内真实组件，经 ui/index.ts 转出；核心指标不写 sources，源项格绑定本包源项', () => {
    const settings = macroResearchCapabilityManifest.settings
    expect(settings.map((setting) => setting.id)).toEqual(['core-indicators', 'policy-treasury-sources'])
    const [core, cells] = settings
    expect(core?.sources).toBeUndefined()
    expect(core?.component).toBe('./settings/CoreIndicatorsSourcesSettings.tsx')
    expect(cells?.sources).toEqual(['policy-path-market', 'fred-rates-liquidity'])
    expect(cells?.component).toBe('./settings/MacroSourceCellsSettings.tsx')
    const ui = readFileSync(join(ROOT, 'capabilities/macro-research/ui/index.ts'), 'utf8')
    for (const setting of settings) {
      const component = join(ROOT, 'capabilities/macro-research', setting.component!)
      expect(existsSync(component)).toBe(true)
      const name = setting.component!.split('/').pop()!.replace(/\.tsx?$/, '')
      expect(ui).toContain(name)
    }
    expect(macroResearchCapabilityManifest.texts?.module).toBe('./i18n/index.ts')
    expect(existsSync(join(ROOT, 'capabilities/macro-research/i18n/index.ts'))).toBe(true)
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${DRAGON}'`)
  })

  it('macro-event-analysis 技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const skill = join(ROOT, 'capabilities/macro-research/skills/macro-event-analysis/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('macro-event-analysis-skill-v1')).toBe('@capabilities/macro-research/skills/macro-event-analysis')
    expect(existsSync(join(ROOT, 'products/market-intelligence/agents/skills/macro-event-analysis'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(macroResearchCapabilityManifest)).not.toContain('market-intelligence')
  })

  it('cards / surfaces 随包声明（组件在包内，挂载位置仍归产品）', () => {
    expect(macroResearchCapabilityManifest.cards).toEqual([
      { id: 'macro-indicator-cards', component: './ui/macro-indicator/IndicatorCards' },
      { id: 'policy-path-card', component: './ui/policy-path/PolicyPathCard' }
    ])
    expect(macroResearchCapabilityManifest.surfaces).toEqual([
      { id: 'macro-indicator-drawer', kind: 'drawer', primary: true },
      { id: 'policy-path-drawer', kind: 'drawer' }
    ])
    for (const card of macroResearchCapabilityManifest.cards) {
      const file = join(ROOT, 'capabilities/macro-research', card.component!)
      expect(existsSync(`${file}.tsx`), card.id).toBe(true)
    }
  })
})
