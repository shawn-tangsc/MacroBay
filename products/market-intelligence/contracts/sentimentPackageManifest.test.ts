import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { sentimentCapabilityManifest } from '@capabilities/sentiment'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceServiceRoutes } from './productServiceRoutes'

/**
 * sentiment 包声明与产品角色目录的一致性守卫（S5 / W1）。
 *
 * 产品角色目录由能力包 manifest 派生（`agentRoleCatalog`），本包 `agents` 必须与它一致；两边一旦漂移立刻红。
 * fear-greed 技能已随第⑥层搬进 `capabilities/sentiment/skills/fear-greed/`；共享表
 * `contracts/agentSkills.ts` 的模块路径行由所有者落。
 */
const TIGER = 'zodiac-tiger'

describe('sentiment 包声明：与产品角色表、设置契约一致', () => {
  it('agent 名单恰好是寅虎一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === TIGER || role.ownerAgentId === TIGER)
      .map((role) => role.agentId)
      .sort()
    const declared = sentimentCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([TIGER])
  })

  it('寅虎是唯一 lead，且声明里的显示元数据与产品表一致', () => {
    const leads = sentimentCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([TIGER])
    expect(sentimentCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === TIGER)
    expect(role?.title).toContain('寅虎')
    expect(role?.moduleName).toBe('情绪交易所')
    expect(role?.skillIds).toContain('fear-greed-skill-v1')
    expect(role?.skillIds).toContain('plain-speech-skill-v1')
    expect(sentimentCapabilityManifest.agents[0]?.roleTitle).toEqual({ 'zh-CN': '情绪交易所', 'en-US': 'Sentiment exchange' })
    expect(sentimentCapabilityManifest.agents[0]?.color).toBe('red')
    expect(sentimentCapabilityManifest.agents[0]?.order).toBe(300)
    expect(sentimentCapabilityManifest.agents[0]?.skills).toEqual(['fear-greed', 'plain-speech'])
  })

  it('fear-greed 技能已归能力包，产品技能根不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/sentiment/skills/fear-greed/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(1000)
    const sectionsGuard = join(root, 'capabilities/sentiment/skills/fear-greed/fearGreedSkillSections.test.ts')
    expect(existsSync(sectionsGuard)).toBe(true)
    expect(existsSync(join(root, 'products/market-intelligence/skills/fear-greed'))).toBe(false)
    expect(existsSync(join(root, 'products/market-intelligence/skills/fearGreedSkillSections.test.ts'))).toBe(false)
  })

  it('id、版本、名、依赖齐全', () => {
    expect(sentimentCapabilityManifest.id).toBe('sentiment')
    expect(sentimentCapabilityManifest.version).toBe(4)
    expect(sentimentCapabilityManifest.name['zh-CN']).toBe('情绪交易所')
    expect(sentimentCapabilityManifest.name['en-US']).toBe('Sentiment exchange')
    expect(sentimentCapabilityManifest.dependsOn).toEqual([
      'market-watch', 'derivatives', 'funds-ledger', 'event-watch'
    ])
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    // 迁移期 job id 的命名空间仍由产品前缀拼出（jobDefinitionIdOf，A9/B4 后收回）；其余声明不得点名产品。
    const { jobs: _jobs, ...withoutJobs } = sentimentCapabilityManifest
    expect(JSON.stringify(withoutJobs)).not.toContain('market-intelligence')
  })

  it('sources 声明两条名下的源项，alternative-fear-greed 的解析器确实在本包', () => {
    const sources = sentimentCapabilityManifest.sources
    expect(sources.map((source) => source.sourceId).sort()).toEqual(['alternative-fear-greed', 'deribit-options'])
    const fearGreed = sources.find((source) => source.sourceId === 'alternative-fear-greed')
    expect(fearGreed?.providerId).toBe('alternative-me')
    expect(fearGreed?.parser).toEqual({
      module: './sources/alternativeFearGreedParser.ts',
      export: 'parseAlternativeFearGreedPayload'
    })
    const root = join(import.meta.dirname, '../../..')
    const parser = fearGreed!.parser
    if (parser === undefined || typeof parser === 'string') throw new Error('parser 缺失')
    const parserFile = readFileSync(join(root, 'capabilities/sentiment', parser.module), 'utf8')
    expect(parserFile).toContain('export function parseAlternativeFearGreedPayload')
    expect(existsSync(join(root, 'capabilities/data-sources/adapters/metricParsers/alternativeFearGreedParser.ts'))).toBe(false)
  })

  it('settings 声明本包 fear-greed 两格：组件真实存在并从 ui 入口按同名导出', () => {
    const [setting] = sentimentCapabilityManifest.settings
    expect(sentimentCapabilityManifest.settings).toHaveLength(1)
    expect(setting?.id).toBe('fear-greed-sources')
    expect(setting?.sources).toEqual(['alternative-fear-greed', 'deribit-options'])
    expect(setting?.component).toBe('./settings/FearGreedSourcesSettings.tsx')
    const root = join(import.meta.dirname, '../../..')
    expect(existsSync(join(root, 'capabilities/sentiment', setting!.component))).toBe(true)
    const component = readFileSync(join(root, 'capabilities/sentiment', setting!.component), 'utf8')
    expect(component).toContain('export function FearGreedSourcesSettings')
    const uiEntry = readFileSync(join(root, 'capabilities/sentiment/ui/index.ts'), 'utf8')
    expect(uiEntry).toContain("from '../settings/FearGreedSourcesSettings'")
    expect(uiEntry).toContain('FearGreedSourcesSettings')
  })

  it('入口只认本领两条工具读口（均 internal），不认领产品的跨能力聚合读口', () => {
    expect(sentimentCapabilityManifest.entrypoints.map(({ id, access }) => ({ id, access }))).toEqual([
      { id: 'query_sentiment_snapshot', access: 'public' },
      { id: 'query_sentiment_series', access: 'public' },
      { id: 'queryFearGreedSnapshot', access: 'public' },
      { id: 'querySentimentOptionsCard', access: 'public' }
    ])
    expect(sentimentCapabilityManifest.readPorts).toEqual({
      module: './public-query/sentimentReadPorts.ts',
      export: 'sentimentReadPorts'
    })
    expect(sentimentCapabilityManifest.entrypoints.slice(0, 2).map(({ id, tool, handler }) => ({
      id,
      hasTool: tool !== undefined,
      hasHandler: handler !== undefined
    }))).toEqual([
      { id: 'query_sentiment_snapshot', hasTool: true, hasHandler: true },
      { id: 'query_sentiment_series', hasTool: true, hasHandler: true }
    ])
    expect(sentimentCapabilityManifest.ipc).toEqual([
      { id: 'sentiment.queryFearGreedSnapshot', channel: 'intelligence.queryFearGreedSnapshot' },
      { id: 'sentiment.querySentimentOptionsCard', channel: 'intelligence.querySentimentOptionsCard' }
    ])
    const routes = new Set(marketIntelligenceServiceRoutes.map(({ method }) => method))
    for (const declaration of sentimentCapabilityManifest.ipc ?? []) {
      expect(routes.has(declaration.channel), declaration.channel).toBe(true)
    }
    expect(sentimentCapabilityManifest.internalTools?.map(({ id, access }) => ({ id, access }))).toEqual([
      { id: 'get_fear_greed_snapshot', access: 'internal' },
      { id: 'get_sentiment_options_card', access: 'internal' }
    ])
    const ids = (sentimentCapabilityManifest.internalTools ?? []).map((entry) => entry.id)
    expect(ids).not.toContain('get_daily_pulse')
    expect(ids).not.toContain('get_latest_conclusion')
    expect(ids).not.toContain('get_evidence_excerpt')
  })

  it('card 是看板恐贪合并卡，surface 是殿里寅虎的运行详情，两处都指向真实挂载', () => {
    const root = join(import.meta.dirname, '../../..')
    expect(sentimentCapabilityManifest.cards).toEqual([
      { id: 'sentiment-options', component: './ui/market-sentiment/SentimentOptionsCard' }
    ])
    expect(existsSync(join(root, 'capabilities/sentiment', sentimentCapabilityManifest.cards[0]!.component + '.tsx'))).toBe(true)
    expect(sentimentCapabilityManifest.surfaces).toEqual([
      { id: 'fear-greed-detail', kind: 'drawer', primary: true }
    ])
    const uiEntry = readFileSync(join(root, 'capabilities/sentiment/ui/index.ts'), 'utf8')
    expect(uiEntry).toContain('SentimentOptionsCard')
    expect(uiEntry).toContain('registerFearGreedDetail')
  })
})
