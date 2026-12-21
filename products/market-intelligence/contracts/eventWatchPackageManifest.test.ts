import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { eventWatchCapabilityManifest } from '@capabilities/event-watch'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceSkills } from '@products/market-intelligence/catalogs/agentSkills'

/**
 * event-watch 包声明与产品角色目录的一致性守卫（E6）。
 *
 * 产品角色目录由能力包 manifest 派生（`agentRoleCatalog`），本包 `agents` 与它必须逐项一致；
 * 两边一旦漂移立刻红。产品不再保留第二份角色表。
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
    expect(eventWatchCapabilityManifest.dependsOn).toEqual([])
    expect(eventWatchCapabilityManifest.entrypoints.map((entry) => [entry.id, entry.access]))
      .toEqual([['query_macro_calendar', 'public'], ['search_release_value', 'public']])
    expect(eventWatchCapabilityManifest.internalTools?.map((entry) => [entry.id, entry.access]))
      .toEqual([['get_calendar_state', 'internal'], ['operate_macro_calendar', 'internal']])
    expect(eventWatchCapabilityManifest.cards.map((card) => [card.id, card.component]))
      .toEqual([['market-calendar', './ui/calendar/MarketCalendarCard']])
    expect(eventWatchCapabilityManifest.surfaces.map((surface) => [surface.id, surface.kind, surface.primary]))
      .toEqual([['calendar-event-detail', 'drawer', true]])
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
    // 通知事件 id 与作业定义 id 按契约保留旧产品命名空间（迁移期字符串零变化），
    // 其余声明（agents/settings/entrypoints/ipc/runtime/sources）不许点名产品。
    const { notifications: _notifications, jobs: _jobs, ...rest } = eventWatchCapabilityManifest
    expect(JSON.stringify(rest)).not.toContain('market-intelligence')
  })
})
