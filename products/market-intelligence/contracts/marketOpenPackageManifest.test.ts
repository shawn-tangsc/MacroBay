import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { marketOpenCapabilityManifest } from '@capabilities/market-open'

import { allAgentRoles } from './agentRoles'

/**
 * market-open 包声明与产品角色表的**漂移守卫**（① 契约/声明，双轨期）。
 *
 * C3 之前名册仍读产品 `contracts/agentRoles.ts`，本包 `agents` 只是声明；两边一旦漂移立刻红。
 */
const ROOSTER = 'zodiac-rooster'

describe('market-open 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是酉鸡一人，没有小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === ROOSTER || role.ownerAgentId === ROOSTER)
      .map((role) => role.agentId)
      .sort()
    const declared = marketOpenCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toEqual([ROOSTER])
  })

  it('酉鸡是唯一 lead，且声明里的显示元数据与产品表一致', () => {
    const leads = marketOpenCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([ROOSTER])
    expect(marketOpenCapabilityManifest.agents.some((agent) => agent.role === 'deputy')).toBe(false)
    const role = allAgentRoles.find((entry) => entry.agentId === ROOSTER)
    expect(role?.title).toContain('酉鸡')
    expect(role?.moduleName).toBe('开盘钟楼')
    expect(role?.color).toBe('lime')
    expect(role?.order).toBe('1000')
    expect(marketOpenCapabilityManifest.agents[0]?.roleTitle).toEqual({ 'zh-CN': '开盘钟楼', 'en-US': 'Market bell' })
    expect(marketOpenCapabilityManifest.agents[0]?.color).toBe('lime')
    expect(marketOpenCapabilityManifest.agents[0]?.order).toBe(1000)
  })

  it('id、版本、名、依赖齐全，且不含设置面与假入口', () => {
    expect(marketOpenCapabilityManifest.id).toBe('market-open')
    expect(marketOpenCapabilityManifest.version).toBe(2)
    expect(marketOpenCapabilityManifest.name['zh-CN']).toBe('开盘钟楼')
    expect(marketOpenCapabilityManifest.name['en-US']).toBe('Market bell')
    expect([...marketOpenCapabilityManifest.dependsOn].sort()).toEqual(
      ['market-watch', 'derivatives', 'funds-ledger', 'sentiment', 'event-watch'].sort()
    )
    expect(marketOpenCapabilityManifest).not.toHaveProperty('settings')
    expect(marketOpenCapabilityManifest).not.toHaveProperty('cards')
  })

  it('酉鸡的技能指向本包的 session-open 与共享的 plain-speech', () => {
    expect(marketOpenCapabilityManifest.agents[0]?.skills).toEqual(['session-open', 'plain-speech'])
    const root = join(import.meta.dirname, '../../..')
    expect(readFileSync(join(root, 'capabilities/market-open/skills/session-open/SKILL.md'), 'utf8').length).toBeGreaterThan(1000)
    expect(readFileSync(join(root, 'capabilities/shared-skills/plain-speech/SKILL.md'), 'utf8').length).toBeGreaterThan(1000)
  })

  it('双轨期产品角色表仍定义这一行（不提前删表）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    expect(table).toContain(`agentId: '${ROOSTER}'`)
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    expect(JSON.stringify(marketOpenCapabilityManifest)).not.toContain('market-intelligence')
  })
})
