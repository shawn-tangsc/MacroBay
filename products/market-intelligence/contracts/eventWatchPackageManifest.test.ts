import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { eventWatchCapabilityManifest } from '@capabilities/event-watch'

import { allAgentRoles } from './agentRoles'
import { marketIntelligenceSkills } from './agentSkills'

/**
 * event-watch 包声明与产品角色表的**漂移守卫**（E6，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红，
 * 避免 manifest 只是纸上另一套角色。产品角色表这轮不删（Chief 口径：双轨、C3 才切注册表）。
 */
const OX = 'zodiac-ox'
const SKILL_NAMES = ['calendar-broadcast', 'calendar-evidence-scout', 'calendar-release-value-lookup', 'ox-macro-event-analysis'] as const

describe('event-watch 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是丑牛 ＋ 主人为丑牛的两只小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === OX || role.ownerAgentId === OX)
      .map((role) => role.agentId)
      .sort()
    const declared = eventWatchCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toHaveLength(3)
  })

  it('丑牛是唯一 lead，其余都是它的 deputy 且主人在产品表里对得上', () => {
    const leads = eventWatchCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([OX])
    for (const agent of eventWatchCapabilityManifest.agents.filter((entry) => entry.role === 'deputy')) {
      expect(agent.owner, `${agent.id} 的主人`).toBe(OX)
      const role = allAgentRoles.find((entry) => entry.agentId === agent.id)
      expect(role?.ownerAgentId, `${agent.id} 在产品表里的主人`).toBe(agent.owner)
    }
  })

  it('id、版本、名、依赖齐全', () => {
    expect(eventWatchCapabilityManifest.id).toBe('event-watch')
    expect(eventWatchCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(eventWatchCapabilityManifest.name['zh-CN']).toBe('事件监听台')
    expect(eventWatchCapabilityManifest.name['en-US']).toBe('Event Watch')
    expect(eventWatchCapabilityManifest.dependsOn).toContain('macro-research')
    expect(eventWatchCapabilityManifest.entrypoints.map((entry) => [entry.id, entry.access]))
      .toEqual([['query_macro_calendar', 'public'], ['get_calendar_state', 'public']])
    expect(eventWatchCapabilityManifest.cards.map((card) => [card.id, card.component]))
      .toEqual([['market-calendar', './ui/calendar/MarketCalendarCard']])
    expect(eventWatchCapabilityManifest.surfaces.map((surface) => [surface.id, surface.kind, surface.primary]))
      .toEqual([['calendar-event-detail', 'drawer', true]])
  })

  it('双轨期产品角色表仍定义这 3 行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    for (const id of eventWatchCapabilityManifest.agents.map((agent) => agent.id)) {
      expect(table, `产品表丢了 ${id}`).toContain(`agentId: '${id}'`)
    }
  })

  it('四本技能已归能力包且全部注册为能力包模块路径', () => {
    const root = join(import.meta.dirname, '../../..')
    for (const name of SKILL_NAMES) {
      const file = join(root, 'capabilities/event-watch/skills', name, 'SKILL.md')
      expect(readFileSync(file, 'utf8').length, name).toBeGreaterThan(0)
    }
    const modules = new Map(marketIntelligenceSkills.map((skill) => [skill.id, skill.module]))
    expect(modules.get('calendar-broadcast-skill-v1')).toBe('@capabilities/event-watch/skills/calendar-broadcast')
    expect(modules.get('calendar-release-value-lookup-skill-v1')).toBe('@capabilities/event-watch/skills/calendar-release-value-lookup')
    expect(modules.get('ox-macro-event-analysis-skill-v1')).toBe('@capabilities/event-watch/skills/ox-macro-event-analysis')
    expect(modules.get('calendar-evidence-scout-skill-v1')).toBe('@capabilities/event-watch/skills/calendar-evidence-scout')
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(eventWatchCapabilityManifest)).not.toContain('market-intelligence')
  })
})
