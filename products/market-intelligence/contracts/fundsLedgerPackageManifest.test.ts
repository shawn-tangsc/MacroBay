import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { fundsLedgerCapabilityManifest } from '@capabilities/funds-ledger'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * funds-ledger 包声明与产品角色表的**漂移守卫**（F1，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红，
 * 避免 manifest 只是纸上另一套角色。产品角色表这轮不删（Chief 口径：双轨、C3 才切注册表）。
 */
const GOAT = 'zodiac-goat'

describe('funds-ledger 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是未羊一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === GOAT || role.ownerAgentId === GOAT)
      .map((role) => role.agentId)
      .sort()
    const declared = fundsLedgerCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([GOAT])
  })

  it('未羊是唯一 lead，且声明里的角色名与产品表一致', () => {
    const leads = fundsLedgerCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([GOAT])
    expect(fundsLedgerCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === GOAT)
    expect(role?.title).toContain('未羊')
    expect(role?.moduleName).toBe('资金账房')
    expect(fundsLedgerCapabilityManifest.agents[0]?.roleTitle).toEqual({ 'zh-CN': '资金账房', 'en-US': 'Funds ledger' })
  })

  it('id、版本、名、依赖齐全', () => {
    expect(fundsLedgerCapabilityManifest.id).toBe('funds-ledger')
    expect(fundsLedgerCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(fundsLedgerCapabilityManifest.name['zh-CN']).toBe('资金账房')
    expect(fundsLedgerCapabilityManifest.name['en-US']).toBe('Funds ledger')
    // `etfFlows` 的连续交易日判据取丑牛包的浏览器入口：这条边是真的，不是纸面依赖。
    expect(fundsLedgerCapabilityManifest.dependsOn).toEqual(['event-watch'])
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${GOAT}'`)
  })

  it('funds 技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/funds-ledger/skills/funds/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('funds-skill-v1')).toBe('@capabilities/funds-ledger/skills/funds')
    expect(existsSync(join(root, 'products/market-intelligence/agents/skills/funds'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(fundsLedgerCapabilityManifest)).not.toContain('market-intelligence')
  })

  it('dependsOn 是真实的边：连续交易日判据确实从丑牛包入口取', () => {
    const root = join(import.meta.dirname, '../../..')
    const etfFlows = readFileSync(join(root, 'capabilities/funds-ledger/contracts/etfFlows.ts'), 'utf8')
    expect(etfFlows).toContain('@capabilities/event-watch/browser')
    expect(fundsLedgerCapabilityManifest.dependsOn).toContain('event-watch')
  })

  it('cards 指向真实的组件导出，且没有 detail（弹层在卡内）', () => {
    const [card] = fundsLedgerCapabilityManifest.cards
    expect(card?.id).toBe('capital-conditions')
    expect(card?.detail).toBeUndefined()
    const modulePath = card?.component?.module
    if (modulePath === undefined) throw new Error('资金卡声明缺少 component.module')
    expect(modulePath).toBe('./ui/CapitalConditionsPanel.tsx')
    const root = join(import.meta.dirname, '../../..')
    // 校验只查文件存在，不查导出名：这里把「声明的是真导出」钉住，改名不再静默通过。
    const source = readFileSync(join(root, 'capabilities/funds-ledger', modulePath), 'utf8')
    expect(source).toContain(`export function ${card?.component?.export ?? ''}`)
  })

  it('sources 的 parser 指向包里真实的导出（站点与 endpoint 各一条 owner）', () => {
    const sources = fundsLedgerCapabilityManifest.sources
    expect(sources.map((source) => source.id).sort()).toEqual([
      '0xrouter-aggregate-provider',
      'cryptoetf-etf-flows',
      'defillama-stablecoins',
      'defillama-tvl'
    ])
    const root = join(import.meta.dirname, '../../..')
    for (const source of sources.filter((entry) => entry.parser !== undefined)) {
      const modulePath = source.parser?.module
      if (modulePath === undefined) throw new Error(`${source.id} 声明缺少 parser.module`)
      expect(modulePath.startsWith('./sources/'), `${source.id} 的 parser 必须在包内`).toBe(true)
      const file = readFileSync(join(root, 'capabilities/funds-ledger', modulePath), 'utf8')
      expect(file, `${source.id} 的导出名不存在`).toContain(`export function ${source.parser?.export ?? ''}`)
    }
    expect(sources.find((source) => source.id === 'cryptoetf-etf-flows')?.cadence).toBe('10m')
  })

  it('settings 声明 capital 三格：component 在 ./settings/ 下、sources 是包内源项的非空子集', () => {
    const settings = fundsLedgerCapabilityManifest.settings
    expect(settings.map((setting) => setting.id)).toEqual(['capital'])
    const [setting] = settings
    expect(setting?.title).toEqual({ 'zh-CN': '资金面', 'en-US': 'Capital' })
    expect(setting?.component).toBe('./settings/CapitalSourceSettings.tsx')
    expect(setting?.sources).toEqual([
      'defillama-stablecoins',
      'cryptoetf-etf-flows',
      '0xrouter-aggregate-provider'
    ])
    const ownSourceIds = new Set(fundsLedgerCapabilityManifest.sources.map((source) => source.id))
    for (const sourceId of setting?.sources ?? []) expect(ownSourceIds.has(sourceId), sourceId).toBe(true)
    const root = join(import.meta.dirname, '../../..')
    const componentPath = setting?.component ?? ''
    expect(componentPath.startsWith('./settings/')).toBe(true)
    const file = join(root, 'capabilities/funds-ledger', componentPath)
    expect(existsSync(file)).toBe(true)
    // 设置中心按「文件名即导出名」懒加载：组件文件与包 ui 入口都必须有同名导出。
    const exportName = componentPath.split('/').at(-1)?.replace(/\.tsx?$/, '') ?? ''
    expect(readFileSync(file, 'utf8')).toContain(`export function ${exportName}`)
    expect(readFileSync(join(root, 'capabilities/funds-ledger/ui/index.ts'), 'utf8')).toContain(exportName)
  })
})
