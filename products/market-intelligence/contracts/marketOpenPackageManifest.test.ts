import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { MARKET_OPEN_SESSION_SLOTS_JOB, marketOpenCapabilityManifest } from '@capabilities/market-open'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'

/**
 * market-open 包声明与产品角色目录的一致性守卫（① 契约/声明）。
 *
 * 产品角色目录由能力包 manifest 派生（`agentRoleCatalog`），本包 `agents` 必须与它一致；两边一旦漂移立刻红。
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
    expect(marketOpenCapabilityManifest.version).toBe(5)
    expect(marketOpenCapabilityManifest.name['zh-CN']).toBe('开盘钟楼')
    expect(marketOpenCapabilityManifest.name['en-US']).toBe('Market bell')
    expect([...marketOpenCapabilityManifest.dependsOn].sort()).toEqual(
      ['briefing', 'market-watch', 'derivatives', 'funds-ledger', 'sentiment', 'event-watch'].sort()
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

  it('声明里没有产品 id（能力层不许点名产品）；迁移期 job id 前缀除外', () => {
    // §4.1.9/§4.1.19：job 声明的 id 迁移期沿用产品旧前缀（<productId>.<suffix>），
    // 命名空间由平台生成装配注入；除 `jobs[].id` 外 manifest 不得出现产品 id。
    const jobs = marketOpenCapabilityManifest.jobs ?? []
    expect(jobs.map(job => job.id)).toEqual([MARKET_OPEN_SESSION_SLOTS_JOB])
    const withoutJobIds = {
      ...marketOpenCapabilityManifest,
      jobs: jobs.map(job => ({ id: '<job-id>' }))
    }
    expect(JSON.stringify(withoutJobIds)).not.toContain('market-intelligence')
  })
})
