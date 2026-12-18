import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { weMediaCapabilityManifest } from '@capabilities/we-media'

import { allAgentRoles } from './agentRoles'

/**
 * we-media 包声明与产品角色表的**漂移守卫**（架构师 2026-12-18，W6/W7 交界）。
 *
 * 现阶段身份行的唯一真源仍是产品 `contracts/agentRoles.ts`（C3 才反向）。包侧声明先写同一份形状，
 * 一旦谁改了一边不改另一边，这里立刻红——否则 W7 的 manifest 只是在纸上写着另一套角色。
 *
 * 判据（逐项，不模糊）：
 * - 包里 7 个 agent id 恰好等于「巳蛇 + 主人为巳蛇的小弟」那 7 行；
 * - 巳蛇是唯一的 `lead`，其余都是 `deputy` 且 `owner === 'zodiac-snake'`；
 * - 包 id / 版本 / 依赖 / 入口都在（入口只认 `generate_post` 为 public）。
 */
const SNAKE = 'zodiac-snake'

describe('we-media 包声明：与产品角色表一致', () => {
  it('agent 名单恰好是巳蛇 ＋ 主人为巳蛇的六只小弟', () => {
    const expected = allAgentRoles
      .filter((role) => role.agentId === SNAKE || role.ownerAgentId === SNAKE)
      .map((role) => role.agentId)
      .sort()
    const declared = weMediaCapabilityManifest.agents.map((agent) => agent.id).sort()
    expect(declared).toEqual(expected)
    expect(declared).toHaveLength(7)
  })

  it('蛇是唯一 lead，其余都是它的 deputy', () => {
    const leads = weMediaCapabilityManifest.agents.filter((agent) => agent.role === 'lead')
    expect(leads.map((agent) => agent.id)).toEqual([SNAKE])
    for (const agent of weMediaCapabilityManifest.agents.filter((entry) => entry.role === 'deputy')) {
      expect(agent.owner, `${agent.id} 的主人`).toBe(SNAKE)
      const role = allAgentRoles.find((entry) => entry.agentId === agent.id)
      expect(role?.ownerAgentId, `${agent.id} 在产品表里的主人`).toBe(agent.owner)
    }
  })

  it('id 与版本、唯一公开入口', () => {
    expect(weMediaCapabilityManifest.id).toBe('we-media')
    expect(weMediaCapabilityManifest.version).toBeGreaterThanOrEqual(1)
    expect(weMediaCapabilityManifest.name['zh-CN']).toBe('新闻编辑部')
    expect(weMediaCapabilityManifest.dependsOn).toContain('intelligence')
    expect(weMediaCapabilityManifest.entrypoints.filter((entry) => entry.access === 'public').map((entry) => entry.id))
      .toEqual(['generate_post'])
    expect(weMediaCapabilityManifest.surfaces.map((surface) => [surface.id, surface.kind, surface.primary]))
      .toEqual([['post-run', 'drawer', true]])
  })

  it('七条身份行只在能力包数据里定义，产品表只剩引用（C3 提前）', () => {
    const table = readFileSync(join(import.meta.dirname, 'agentRoles.ts'), 'utf8')
    for (const id of weMediaCapabilityManifest.agents.map((agent) => agent.id)) {
      expect(table, `产品表仍自己定义 ${id}`).not.toContain(`agentId: '${id}'`)
    }
    // 反向 import 的那一行必须在：产品不再有第二份名册。
    expect(table).toContain("@capabilities/we-media/capability.manifest")
    expect(table).toContain('weMediaLeadRole')
    expect(table).toContain('weMediaDeputyRoles')
  })

  it('声明里没有产品 id（能力层不许点名产品）', () => {
    const text = JSON.stringify(weMediaCapabilityManifest)
    expect(text).not.toContain('market-intelligence')
  })
})
