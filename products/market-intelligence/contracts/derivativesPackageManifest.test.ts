import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { derivativesCapabilityManifest } from '@capabilities/derivatives'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * derivatives 包声明与产品角色表的**漂移守卫**（D1/D2，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红，
 * 避免 manifest 只是纸上另一套角色。产品角色表这轮不删（Chief 口径：双轨、C3 才切注册表）。
 */
const DOG = 'zodiac-dog'

describe('derivatives 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是戌狗一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === DOG || role.ownerAgentId === DOG)
      .map((role) => role.agentId)
      .sort()
    const declared = derivativesCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([DOG])
  })

  it('戌狗是唯一 lead，且声明里的角色名与产品表一致', () => {
    const leads = derivativesCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([DOG])
    expect(derivativesCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === DOG)
    expect(role?.title).toContain('戌狗')
    expect(role?.moduleName).toBe('合约赌坊')
    expect(role?.skillIds).toContain('positioning-skill-v1')
    expect(derivativesCapabilityManifest.agents[0]?.roleTitle).toEqual({ 'zh-CN': '合约赌坊', 'en-US': 'Contract desk' })
    expect(derivativesCapabilityManifest.agents[0]?.skills).toEqual(['positioning'])
    expect(derivativesCapabilityManifest.agents[0]?.avatar).toBe('assets/avatars/zodiac-dog.jpg')
    expect(existsSync(join(import.meta.dirname, '../../../assets/avatars/zodiac-dog.jpg'))).toBe(true)
  })

  it('id、版本、名、依赖齐全', () => {
    expect(derivativesCapabilityManifest.id).toBe('derivatives')
    expect(derivativesCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(derivativesCapabilityManifest.name['zh-CN']).toBe('合约赌坊')
    expect(derivativesCapabilityManifest.name['en-US']).toBe('Contract desk')
    expect(derivativesCapabilityManifest.dependsOn).toEqual([])
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${DOG}'`)
  })

  it('positioning 技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/derivatives/skills/positioning/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('positioning-skill-v1')).toBe('@capabilities/derivatives/skills/positioning')
    expect(existsSync(join(root, 'products/market-intelligence/agents/skills/positioning'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(derivativesCapabilityManifest)).not.toContain('market-intelligence')
  })

  it('sources 声明三个源项：binance-futures-positioning 的 parser 指向包内文件，两条 0xRouter 按需读', () => {
    const declared = derivativesCapabilityManifest.sources.map((source) => [
      source.id, source.source, source.endpoint, source.parser?.module, source.parser?.export
    ])
    expect(declared).toEqual([
      [
        'binance-futures-positioning',
        'binance',
        'https://fapi.binance.com/fapi/v1/fundingRate',
        './sources/binanceFuturesPositioningParser.ts',
        'parseBinanceFundingRatePayload'
      ],
      [
        '0xrouter-futures-long-short-ratio',
        '0xrouter',
        'https://0xrouter.app/cexdata/futures/funding-rate/top-long-short-position-ratio/history',
        undefined,
        undefined
      ],
      [
        '0xrouter-futures-liquidation-map',
        '0xrouter',
        'https://0xrouter.app/cexdata/futures/liquidation/aggregated-map',
        undefined,
        undefined
      ]
    ])
  })

  it('settings 声明：源项配置指向 ./settings/ 下的组件且源项是本包 sources 的子集', () => {
    const root = join(import.meta.dirname, '../../..')
    const settings = derivativesCapabilityManifest.settings
    expect(settings.map((setting) => setting.id)).toEqual(['contract-sources'])
    const setting = settings[0]!
    expect(setting.title).toEqual({ 'zh-CN': '合约数据源', 'en-US': 'Contract data sources' })
    expect(setting.component).toBe('./settings/DerivativesSourcesSettings.tsx')
    expect(existsSync(join(root, 'capabilities/derivatives/settings/DerivativesSourcesSettings.tsx'))).toBe(true)
    expect(setting.sources).toEqual([
      'binance-futures-positioning',
      '0xrouter-futures-long-short-ratio',
      '0xrouter-futures-liquidation-map'
    ])
    const declaredSources = new Set(derivativesCapabilityManifest.sources.map((source) => source.id))
    for (const sourceId of setting.sources ?? []) expect(declaredSources.has(sourceId), sourceId).toBe(true)
    const uiEntry = readFileSync(join(root, 'capabilities/derivatives/ui/index.ts'), 'utf8')
    expect(uiEntry).toContain("export { DerivativesSourcesSettings, type DerivativesSourcesSettingsProps } from '../settings/DerivativesSourcesSettings'")
  })
})
