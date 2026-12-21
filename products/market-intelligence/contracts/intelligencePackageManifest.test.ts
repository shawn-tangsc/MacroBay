import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { intelligenceCapabilityManifest } from '@capabilities/intelligence'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceSkills } from '@products/market-intelligence/catalogs/agentSkills'

/**
 * intelligence 包声明与产品角色目录的一致性守卫（I1）。
 *
 * 产品角色目录由能力包 manifest 派生（`agentRoleCatalog`），本包 `agents` 与它必须逐项一致；
 * 两边一旦漂移立刻红。产品不再保留第二份角色表。
 */
const MONKEY = 'zodiac-monkey'
const DEPUTIES = ['zodiac-monkey-fetch', 'zodiac-monkey-digest']

describe('intelligence 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是申猴 ＋ 主人为申猴的两只小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === MONKEY || role.ownerAgentId === MONKEY)
      .map((role) => role.agentId)
      .sort()
    const declared = intelligenceCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([...DEPUTIES, MONKEY].sort())
  })

  it('申猴是唯一 lead，两只小弟归它名下，显示字段与产品表逐项一致', () => {
    const leads = intelligenceCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([MONKEY])
    for (const agent of intelligenceCapabilityManifest.agents.filter((entry) => entry.role === 'deputy')) {
      expect(agent.owner, `${agent.id} 的主人`).toBe(MONKEY)
      const role = allAgentRoles.find((entry) => entry.agentId === agent.id)
      expect(role?.ownerAgentId, `${agent.id} 在产品表里的主人`).toBe(agent.owner)
    }
    for (const agent of intelligenceCapabilityManifest.agents) {
      const role = allAgentRoles.find((entry) => entry.agentId === agent.id)!
      expect(agent.title, `${agent.id} 显示名`).toEqual({ 'zh-CN': role.zh, 'en-US': role.en })
      expect(agent.color, `${agent.id} 颜色`).toBe(role.color)
      expect(agent.order, `${agent.id} 顺序`).toBe(Number(role.order))
      expect(agent.skills, `${agent.id} 技能`).toEqual(['news-sentiment-analysis', 'plain-speech'])
    }
    expect(intelligenceCapabilityManifest.agents[0]?.roleTitle)
      .toEqual({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' })
  })

  it('id、版本、名、依赖齐全', () => {
    expect(intelligenceCapabilityManifest.id).toBe('intelligence')
    expect(intelligenceCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(intelligenceCapabilityManifest.name['zh-CN']).toBe('情报黑市')
    expect(intelligenceCapabilityManifest.name['en-US']).toBe('Intelligence')
    expect(intelligenceCapabilityManifest.dependsOn).toEqual([
      'briefing', 'market-open', 'sentiment', 'funds-ledger', 'derivatives', 'market-watch', 'event-watch'
    ])
  })

  it('舆情技能已归能力包、注册为能力包模块路径，产品目录不再留副本', () => {
    const root = join(import.meta.dirname, '../../..')
    const skill = join(root, 'capabilities/intelligence/skills/news-sentiment-analysis/SKILL.md')
    expect(existsSync(skill)).toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    const modules = new Map(marketIntelligenceSkills.map((entry) => [entry.id, entry.module]))
    expect(modules.get('news-sentiment-analysis-skill-v1'))
      .toBe('@capabilities/intelligence/skills/news-sentiment-analysis')
    expect(existsSync(join(root, 'products/market-intelligence/skills/news-sentiment-analysis'))).toBe(false)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    // 通知事件 id 本身带产品前缀，由 identity 分段拼出；作业 id 迁移期沿用产品命名空间
    // （jobIds.ts，平台装配收回前）；这里查其余声明本体，不查这两处。
    const { notifications: _notifications, jobs: _jobs, ...declaration } = intelligenceCapabilityManifest
    expect(JSON.stringify(declaration)).not.toContain('market-intelligence')
  })
})
