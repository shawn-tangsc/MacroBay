import { describe, expect, it } from 'vitest'

import { DSH_PRESETS } from './dshPresets.ts'
import {
  TOOL_SCOPE_BUILTIN_UNIVERSE,
  TOOL_SCOPE_CHANNEL_BOT_ACTIONS,
  TOOL_SCOPE_COMMON_BUILTIN,
  TOOL_SCOPE_COMMON_MCP,
  TOOL_SCOPE_MAIN_ADMIN_BUILTIN,
  TOOL_SCOPE_MCP_ACTION_NAMES,
  TOOL_SCOPE_MCP_NAMES,
  TOOL_SCOPE_MCP_PREFIX,
  TOOL_SCOPE_MCP_READ_NAMES,
  TOOL_SCOPE_SNAKE_LINE_ROLE_IDS,
  TOOL_SCOPE_SUPPLEMENTS,
  TOOL_SCOPE_VISIBLE_BUILTIN_NAMES
} from './dshToolScopeCatalog.ts'
import {
  computeToolScopePolicy,
  type ToolScopePolicy,
  type ToolScopeRoleInput
} from './dshToolScopePolicy.ts'
import { TOOL_SCOPE_FALLBACK_USAGE } from './dshToolScopeUsageSnapshot.ts'

const generatedRoles: readonly ToolScopeRoleInput[] = DSH_PRESETS
  .filter((preset) => preset.id !== 'chief')
  .map((preset) => ({
    id: preset.id,
    ...(preset.tools === undefined ? {} : { tools: preset.tools }),
    ...(preset.builtinTools === undefined ? {} : { builtinTools: preset.builtinTools })
  }))

const policyWith = (usage: Readonly<Record<string, readonly string[]>>): ToolScopePolicy =>
  computeToolScopePolicy({ roles: generatedRoles, usage })

const allow = (policy: ToolScopePolicy, roleId: string): Set<string> => {
  const role = policy.roles[roleId]
  if (role === undefined) throw new Error(`missing role ${roleId}`)
  return new Set(role.keep)
}

describe('剪固定前缀 G1：白名单覆盖对账', () => {
  const clean = policyWith({})

  it('角色集合 = 24 个生成角色 + chief + channel-bot + group-relay，没有未知名字', () => {
    expect(generatedRoles).toHaveLength(24)
    expect(Object.keys(clean.roles).sort()).toEqual(
      [...generatedRoles.map((role) => role.id), 'chief', 'channel-bot', 'group-relay'].sort()
    )
    expect(clean.unknownNames).toEqual([])
    expect(clean.ignoredUsageRoles).toEqual([])
  })

  it('每角色 allow 覆盖公共 7 / 基线 17 / 角色声明 / 补声明，且名字全在全集里', () => {
    const mcp = new Set(TOOL_SCOPE_MCP_NAMES)
    const builtin = new Set(TOOL_SCOPE_BUILTIN_UNIVERSE)
    for (const role of generatedRoles) {
      const allowed = allow(clean, role.id)
      for (const name of TOOL_SCOPE_COMMON_MCP) expect(allowed.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `${role.id} ${name}`).toBe(true)
      for (const name of TOOL_SCOPE_COMMON_BUILTIN) expect(allowed.has(name), `${role.id} ${name}`).toBe(true)
      for (const name of role.tools ?? []) expect(allowed.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `${role.id} ${name}`).toBe(true)
      for (const name of role.builtinTools ?? []) expect(allowed.has(name), `${role.id} ${name}`).toBe(true)
      const supplement = TOOL_SCOPE_SUPPLEMENTS[role.id]
      for (const name of supplement?.mcp ?? []) expect(allowed.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `${role.id} ${name}`).toBe(true)
      for (const name of supplement?.builtin ?? []) expect(allowed.has(name), `${role.id} ${name}`).toBe(true)
    }
    for (const role of Object.values(clean.roles)) {
      for (const name of role.keep) {
        const ok = name.startsWith(TOOL_SCOPE_MCP_PREFIX)
          ? mcp.has(name.slice(TOOL_SCOPE_MCP_PREFIX.length))
          : builtin.has(name)
        expect(ok, `${role.roleId} 的 allow 名字 ${name} 不在全集`).toBe(true)
      }
    }
  })

  it('6 条补声明 + 弯角 search_release_value + 巳蛇线 7 只 read 都在白名单里', () => {
    const hasMcp = (role: string, name: string): boolean => allow(clean, role).has(`${TOOL_SCOPE_MCP_PREFIX}${name}`)
    const hasBuiltin = (role: string, name: string): boolean => allow(clean, role).has(name)
    expect(hasBuiltin('zodiac-monkey', 'web_search')).toBe(true)
    expect(hasBuiltin('zodiac-monkey-digest', 'web_search')).toBe(true)
    expect(hasMcp('zodiac-monkey-fetch', 'get_square_hot_topics')).toBe(true)
    expect(hasBuiltin('zodiac-monkey-fetch', 'bash')).toBe(true)
    expect(hasBuiltin('zodiac-monkey-news-a', 'bash')).toBe(true)
    for (const job of ['job_output', 'job_list', 'job_kill']) expect(hasBuiltin('zodiac-monkey-fetch', job)).toBe(true)
    expect(hasMcp('zodiac-rabbit', 'get_evidence_excerpt')).toBe(true)
    expect(hasBuiltin('ox-division-checker', 'web_search')).toBe(true)
    expect(hasMcp('ox-division-checker', 'search_release_value')).toBe(true)
    expect(hasMcp('publish-writer-molin', 'get_cross_asset_snapshot')).toBe(true)
    expect(hasMcp('publish-writer-bailin', 'get_cross_asset_snapshot')).toBe(true)
    for (const role of TOOL_SCOPE_SNAKE_LINE_ROLE_IDS) expect(hasBuiltin(role, 'read'), role).toBe(true)
  })

  it('近 7 天用量并集被完整吸收；过时工具只进 unknownNames 不静默算 allow', () => {
    const policy = policyWith(TOOL_SCOPE_FALLBACK_USAGE)
    const mcp = new Set(TOOL_SCOPE_MCP_NAMES)
    const builtin = new Set(TOOL_SCOPE_BUILTIN_UNIVERSE)
    for (const [roleId, names] of Object.entries(TOOL_SCOPE_FALLBACK_USAGE)) {
      const allowed = allow(policy, roleId)
      for (const name of names) {
        if (name.startsWith(TOOL_SCOPE_MCP_PREFIX)) {
          const bare = name.slice(TOOL_SCOPE_MCP_PREFIX.length)
          if (mcp.has(bare)) expect(allowed.has(name), `${roleId} ${name}`).toBe(true)
        } else if (builtin.has(name)) {
          expect(allowed.has(name), `${roleId} ${name}`).toBe(true)
        }
      }
    }
    expect(policy.unknownNames.map((entry) => entry.name).sort()).toEqual([
      'mcp__macrobay__list_post_candidates',
      'mcp__macrobay__pick_post_candidates'
    ])
    expect(policy.unknownNames.every((entry) => entry.roleId === 'zodiac-snake')).toBe(true)
  })

  it('午马（声明 0 把）只有公共 MCP 7 + 基线 17，不被静默补别的', () => {
    const allowed = allow(clean, 'zodiac-horse')
    expect([...allowed].filter((name) => name.startsWith(TOOL_SCOPE_MCP_PREFIX)).sort()).toEqual(
      TOOL_SCOPE_COMMON_MCP.map((name) => `${TOOL_SCOPE_MCP_PREFIX}${name}`).sort()
    )
    expect([...allowed].filter((name) => !name.startsWith(TOOL_SCOPE_MCP_PREFIX)).sort()).toEqual([...TOOL_SCOPE_COMMON_BUILTIN].sort())
  })

  it('固定角色：只读并集 + 公共 7；chief 保留 team-admin 四把；channel-bot 保留自主动作', () => {
    const chief = allow(clean, 'chief')
    const channelBot = allow(clean, 'channel-bot')
    for (const name of TOOL_SCOPE_MCP_READ_NAMES) {
      expect(chief.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `chief ${name}`).toBe(true)
      expect(channelBot.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `channel-bot ${name}`).toBe(true)
    }
    for (const name of TOOL_SCOPE_MAIN_ADMIN_BUILTIN) expect(chief.has(name), `chief ${name}`).toBe(true)
    for (const name of TOOL_SCOPE_CHANNEL_BOT_ACTIONS) {
      expect(channelBot.has(`${TOOL_SCOPE_MCP_PREFIX}${name}`), `channel-bot ${name}`).toBe(true)
    }
    // 写手/评论线动作不因固定角色身份扩散。
    expect(channelBot.has(`${TOOL_SCOPE_MCP_PREFIX}publish_channel_post`)).toBe(false)
    expect(chief.has(`${TOOL_SCOPE_MCP_PREFIX}generate_post`)).toBe(false)
    expect(chief.has('open_canvas')).toBe(false)
    expect(channelBot.has('request_secret')).toBe(false)
  })

  it('用量可以补固定角色的现存动作；group-relay 只允许 group_relay', () => {
    const policy = policyWith({
      chief: ['mcp__macrobay__get_post_record', 'read_own_chat', 'bot_remember'],
      'group-relay': ['group_relay'],
      selfcheck: ['bash']
    })
    const chief = allow(policy, 'chief')
    expect(chief.has('mcp__macrobay__get_post_record')).toBe(true)
    expect(chief.has('mcp__macrobay__get_post_record')).toBe(true)
    expect([...allow(policy, 'group-relay')]).toEqual(['group_relay'])
    expect(policy.ignoredUsageRoles).toEqual(['selfcheck'])
  })
})

describe('剪固定前缀 G3：deny 完备与保留名', () => {
  it('MCP 59 把（39 只读 + 20 动作）与内置全集都有定义', () => {
    expect(TOOL_SCOPE_MCP_NAMES).toHaveLength(59)
    expect(TOOL_SCOPE_MCP_ACTION_NAMES).toHaveLength(20)
    expect(TOOL_SCOPE_MCP_READ_NAMES).toHaveLength(39)
    expect(new Set([...TOOL_SCOPE_MCP_READ_NAMES, ...TOOL_SCOPE_MCP_ACTION_NAMES]).size).toBe(59)
    expect(TOOL_SCOPE_VISIBLE_BUILTIN_NAMES).toHaveLength(54)
    expect(TOOL_SCOPE_BUILTIN_UNIVERSE.length).toBeGreaterThan(54)
    expect(TOOL_SCOPE_BUILTIN_UNIVERSE).not.toContain('run_code')
  })

  it('每角色 keep ∪ deny 覆盖 MCP 全集与内置全集，keep ∩ deny 为空，run_code 永不进 deny', () => {
    const policy = policyWith(TOOL_SCOPE_FALLBACK_USAGE)
    const universe = [
      ...TOOL_SCOPE_MCP_NAMES.map((name) => `${TOOL_SCOPE_MCP_PREFIX}${name}`),
      ...TOOL_SCOPE_BUILTIN_UNIVERSE
    ]
    for (const role of Object.values(policy.roles)) {
      const keep = new Set(role.keep)
      const deny = new Set(role.deny)
      for (const name of universe) {
        expect(keep.has(name) || deny.has(name), `${role.roleId} 漏掉 ${name}`).toBe(true)
      }
      expect([...keep].some((name) => deny.has(name)), `${role.roleId} keep/deny 有交集`).toBe(false)
      expect(deny.has('run_code')).toBe(false)
      expect(role.keep).not.toContain('run_code')
    }
  })
})
