import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { derivativesCapabilityManifest } from '@capabilities/derivatives'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceSkills } from '@products/market-intelligence/catalogs/agentSkills'

/**
 * derivatives 包声明与产品角色目录的一致性守卫（D1/D2）。
 *
 * 产品角色目录由能力包 manifest 派生（`agentRoleCatalog`），本包 `agents` 与它必须逐项一致；
 * 两边一旦漂移立刻红。产品不再保留第二份角色表。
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
    expect(derivativesCapabilityManifest.agents[0]?.skills).toEqual(['positioning', 'plain-speech'])
    expect(derivativesCapabilityManifest.agents[0]?.avatar).toBe('assets/avatars/zodiac-dog.jpg')
    expect(existsSync(join(import.meta.dirname, '../../../assets/avatars/zodiac-dog.jpg'))).toBe(true)
  })

  it('id、版本、名、依赖齐全', () => {
    expect(derivativesCapabilityManifest.id).toBe('derivatives')
    expect(derivativesCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(derivativesCapabilityManifest.name['zh-CN']).toBe('合约赌坊')
    expect(derivativesCapabilityManifest.name['en-US']).toBe('Contract desk')
    expect(derivativesCapabilityManifest.dependsOn).toEqual(['market-watch', 'funds-ledger', 'event-watch'])
  })

  it('positioning 技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/derivatives/skills/positioning/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('positioning-skill-v1')).toBe('@capabilities/derivatives/skills/positioning')
    expect(existsSync(join(root, 'products/market-intelligence/skills/positioning'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    // 迁移期 job id 的命名空间仍由产品前缀拼出（jobDefinitionIdOf，A9/B4 后收回）；其余声明不得点名产品。
    const { jobs: _jobs, ...withoutJobs } = derivativesCapabilityManifest
    expect(JSON.stringify(withoutJobs)).not.toContain('market-intelligence')
  })

  it('sources 声明七个源项：binance-futures-positioning 的 parser 指向包内文件，其余按需读', () => {
    const declared = derivativesCapabilityManifest.sources.map((source) => [
      source.sourceId, source.providerId, source.endpoint,
      typeof source.parser === 'object' ? source.parser.module : source.parser,
      typeof source.parser === 'object' ? source.parser.export : undefined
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
      ],
      ['binance-futures-long-short-ratio', 'binance', undefined, undefined, undefined],
      ['0xrouter-futures-liquidation-flow', '0xrouter', undefined, undefined, undefined],
      ['0xrouter-futures-positioning-flows', '0xrouter', undefined, undefined, undefined],
      ['0xrouter-hyperliquid-whales', '0xrouter', undefined, undefined, undefined]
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
    const declaredSources = new Set(derivativesCapabilityManifest.sources.map((source) => source.sourceId))
    for (const sourceId of setting.sources ?? []) expect(declaredSources.has(sourceId), sourceId).toBe(true)
    const uiEntry = readFileSync(join(root, 'capabilities/derivatives/ui/index.ts'), 'utf8')
    expect(uiEntry).toContain("export { DerivativesSourcesSettings, type DerivativesSourcesSettingsProps } from '../settings/DerivativesSourcesSettings'")
  })
})
