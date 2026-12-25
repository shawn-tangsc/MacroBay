/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**按角色算工具白名单与 deny 集**（纯计算，不读写文件、不碰 DSH）。
 *
 * 白名单公式（定稿 v2）：
 *   MCP = 角色声明 tools ∪ 公共 MCP 7 ∪ 补声明 ∪ 近 7 天用量并集
 *   内置 = 基线 17 ∪ 角色声明 builtinTools ∪ 补声明 ∪ 近 7 天用量并集
 * 固定角色：只读 MCP 并集（39）∪ 公共 7 ∪ 各自动作 ∪ 用量；chief 另保留 team-admin 四把。
 * group-relay（房间 relay 会话，伪角色）只保留 group_relay；未映射会话不在本表内。
 *
 * `keep` 是最终 assembled schema 的**精确工具名**（内置裸名；MCP 为 `mcp__macrobay__<name>`）。
 * `deny` 是已知全集扣掉 keep（永不含 `run_code`），供 `agent.ctx.tools.restrict({ deny })` 处理 inherited。
 * assembled 过滤与 guard 两层用 keep（白名单），未知新工具天然被挡（fail-closed）。
 */

import {
  TOOL_SCOPE_BUILTIN_UNIVERSE,
  TOOL_SCOPE_CHANNEL_BOT_ACTIONS,
  TOOL_SCOPE_COMMON_BUILTIN,
  TOOL_SCOPE_COMMON_MCP,
  TOOL_SCOPE_FIXED_ROLE_IDS,
  TOOL_SCOPE_FORBIDDEN_DENY_NAMES,
  TOOL_SCOPE_MAIN_ADMIN_BUILTIN,
  TOOL_SCOPE_MCP_NAMES,
  TOOL_SCOPE_MCP_PREFIX,
  TOOL_SCOPE_MCP_READ_NAMES,
  TOOL_SCOPE_SNAKE_LINE_ROLE_IDS,
  TOOL_SCOPE_SUPPLEMENTS
} from './dshToolScopeCatalog.ts'

export type ToolScopeRoleInput = Readonly<{
  id: string
  tools?: readonly string[]
  builtinTools?: readonly string[]
}>

/** `roleId -> 近 7 天用过的工具名（MCP 为 mcp__macrobay__* 或裸名，内置为裸名）`。 */
export type ToolScopeUsage = Readonly<Record<string, readonly string[]>>

export type ToolScopeUnknownName = Readonly<{
  roleId: string
  name: string
  /** `mcp`：角色声明的 MCP 名字或用量里的 MCP 名字不在当前目录；`builtin`：内置全集里没有。 */
  kind: 'mcp' | 'builtin' | 'supplement'
}>

export type ToolScopeRolePolicy = Readonly<{
  roleId: string
  /** 允许的 MCP bare 名（不含 mcp__ 前缀）。 */
  mcp: readonly string[]
  /** 允许的内置工具裸名。 */
  builtin: readonly string[]
  /** 最终 schema 精确名（排序后）。 */
  keep: readonly string[]
  /** 交给 tools.restrict 的 inherited 隐藏名单（排序后，绝不含 run_code）。 */
  deny: readonly string[]
}>

export type ToolScopePolicy = Readonly<{
  roles: Readonly<Record<string, ToolScopeRolePolicy>>
  /** 声明 / 补声明 / 用量里出现、但当前目录/全集没有的名字；守卫要求为空。 */
  unknownNames: readonly ToolScopeUnknownName[]
  /** 用量里出现、但不属于任何已注册角色/固定角色的 roleId（运行时忽略）。 */
  ignoredUsageRoles: readonly string[]
}>

const MCP_SET = new Set(TOOL_SCOPE_MCP_NAMES)
const BUILTIN_SET = new Set(TOOL_SCOPE_BUILTIN_UNIVERSE)
const FORBIDDEN_DENY = new Set(TOOL_SCOPE_FORBIDDEN_DENY_NAMES)
const USAGE_MCP_PREFIX = TOOL_SCOPE_MCP_PREFIX

type MutableRole = { roleId: string; mcp: Set<string>; builtin: Set<string> }

export function computeToolScopePolicy(input: {
  roles: readonly ToolScopeRoleInput[]
  usage?: ToolScopeUsage
}): ToolScopePolicy {
  const usage = input.usage ?? {}
  const unknownNames: ToolScopeUnknownName[] = []
  const rawRoleIds = input.roles.map((role) => role.id)
  const roleById = new Map<string, ToolScopeRoleInput>()
  for (const role of input.roles) {
    if (roleById.has(role.id)) throw new Error(`tool-scope duplicate role declaration: ${role.id}`)
    roleById.set(role.id, role)
  }
  const knownRoleIds = new Set([
    ...rawRoleIds,
    TOOL_SCOPE_FIXED_ROLE_IDS.chief,
    TOOL_SCOPE_FIXED_ROLE_IDS.channelBot,
    TOOL_SCOPE_FIXED_ROLE_IDS.groupRelay
  ])

  const addDeclared = (target: MutableRole, names: readonly string[] | undefined, kind: 'mcp' | 'builtin'): void => {
    for (const name of names ?? []) {
      const valid = kind === 'mcp' ? MCP_SET.has(name) : BUILTIN_SET.has(name)
      if (!valid) {
        unknownNames.push({ roleId: target.roleId, name, kind })
        continue
      }
      if (kind === 'mcp') target.mcp.add(name)
      else target.builtin.add(name)
    }
  }
  const addSupplement = (target: MutableRole, roleId: string): void => {
    const supplement = TOOL_SCOPE_SUPPLEMENTS[roleId]
    if (supplement === undefined) return
    for (const name of supplement.mcp ?? []) {
      if (!MCP_SET.has(name)) {
        unknownNames.push({ roleId, name, kind: 'supplement' })
        continue
      }
      target.mcp.add(name)
    }
    for (const name of supplement.builtin ?? []) {
      if (!BUILTIN_SET.has(name)) {
        unknownNames.push({ roleId, name, kind: 'supplement' })
        continue
      }
      target.builtin.add(name)
    }
  }
  const addUsage = (target: MutableRole): void => {
    for (const name of usage[target.roleId] ?? []) {
      if (name.startsWith(USAGE_MCP_PREFIX)) {
        const bare = name.slice(USAGE_MCP_PREFIX.length)
        if (MCP_SET.has(bare)) target.mcp.add(bare)
        else unknownNames.push({ roleId: target.roleId, name, kind: 'mcp' })
        continue
      }
      // 日志里可能同时出现裸的 MCP 名（旧工具）或内置名；只收当前全集里的内置名。
      if (BUILTIN_SET.has(name)) target.builtin.add(name)
      else if (!MCP_SET.has(name)) unknownNames.push({ roleId: target.roleId, name, kind: 'builtin' })
      else target.mcp.add(name)
    }
  }

  const roles: Record<string, ToolScopeRolePolicy> = {}
  const finish = (mutable: MutableRole): void => {
    // 跨平台同一能力：Windows 上 bash 的位置是 pwsh（standard preset 同理二选一挂载）。
    // bash 的 run_in_background 需要 job 注册表；角色能用 shell 就一并保留 job_*（不剪功能）。
    if (mutable.builtin.has('bash') || mutable.builtin.has('pwsh')) {
      mutable.builtin.add('bash')
      mutable.builtin.add('pwsh')
      mutable.builtin.add('job_kill')
      mutable.builtin.add('job_list')
      mutable.builtin.add('job_output')
    }
    const mcp = [...mutable.mcp].sort()
    const builtin = [...mutable.builtin].sort()
    const keep = [
      ...mcp.map((name) => `${USAGE_MCP_PREFIX}${name}`),
      ...builtin
    ].sort()
    const keepSet = new Set(keep)
    const deny = [
      ...TOOL_SCOPE_MCP_NAMES.map((name) => `${USAGE_MCP_PREFIX}${name}`),
      ...TOOL_SCOPE_BUILTIN_UNIVERSE
    ]
      .filter((name) => !FORBIDDEN_DENY.has(name) && !keepSet.has(name))
    // 去重并稳定排序：写盘结果只跟策略有关，不跟 Set 迭代顺序有关。
    roles[mutable.roleId] = Object.freeze({
      roleId: mutable.roleId,
      mcp: Object.freeze(mcp),
      builtin: Object.freeze(builtin),
      keep: Object.freeze(keep),
      deny: Object.freeze([...new Set(deny)].sort())
    })
  }

  for (const role of input.roles) {
    const mutable: MutableRole = {
      roleId: role.id,
      mcp: new Set([...TOOL_SCOPE_COMMON_MCP, ...(role.tools ?? [])]),
      builtin: new Set([...TOOL_SCOPE_COMMON_BUILTIN, ...(role.builtinTools ?? [])])
    }
    addSupplement(mutable, role.id)
    if (TOOL_SCOPE_SNAKE_LINE_ROLE_IDS.includes(role.id)) mutable.builtin.add('read')
    addUsage(mutable)
    finish(mutable)
  }

  // 固定角色：以声明无关的只读并集起算，再叠公共 / 动作 / 用量；不走角色表补声明。
  {
    const mutable: MutableRole = {
      roleId: TOOL_SCOPE_FIXED_ROLE_IDS.chief,
      mcp: new Set([...TOOL_SCOPE_MCP_READ_NAMES, ...TOOL_SCOPE_COMMON_MCP]),
      builtin: new Set([...TOOL_SCOPE_COMMON_BUILTIN, ...TOOL_SCOPE_MAIN_ADMIN_BUILTIN])
    }
    addUsage(mutable)
    finish(mutable)
  }
  {
    const mutable: MutableRole = {
      roleId: TOOL_SCOPE_FIXED_ROLE_IDS.channelBot,
      mcp: new Set([...TOOL_SCOPE_MCP_READ_NAMES, ...TOOL_SCOPE_COMMON_MCP, ...TOOL_SCOPE_CHANNEL_BOT_ACTIONS]),
      builtin: new Set([...TOOL_SCOPE_COMMON_BUILTIN])
    }
    addUsage(mutable)
    finish(mutable)
  }
  {
    const mutable: MutableRole = {
      roleId: TOOL_SCOPE_FIXED_ROLE_IDS.groupRelay,
      mcp: new Set(),
      builtin: new Set(['group_relay'])
    }
    addUsage(mutable)
    finish(mutable)
  }

  // 明面上不允许混进固定角色通道：生成角色 id 与固定 id 撞名时直接暴露，不静默覆盖。
  const ignoredUsageRoles = Object.keys(usage).filter((roleId) => !knownRoleIds.has(roleId)).sort()
  return Object.freeze({
    roles: Object.freeze(roles),
    unknownNames: Object.freeze(unknownNames),
    ignoredUsageRoles: Object.freeze(ignoredUsageRoles)
  })
}
