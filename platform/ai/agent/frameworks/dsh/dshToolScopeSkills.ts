/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**技能目录白名单**（纯计算）。
 *
 * 每角色允许 = 该 bot 挂载的技能 ∪ 6 本全局保留技能 ∪ 角色 instructions / 技能 / postgen 规则点名的技能。
 * `excludedSkills` = 已知技能名 − 允许。DSH 的 `@deepseek-ai/dsh-tool-skill` 对 excludedSkills 的语义是
 * 「不进目录 + `skill` 按名加载失败 + `/name` 不触发」，技能本体不删（架构师阻断 3、Chief 2026-12-26 定稿）。
 * 因此允许集漏一个名字会直接变成「该角色需要的技能不可用」——G5 守卫比任何算盘都优先。
 */

/** 6 本全局保留技能（2026-12-26 用户/架构师定稿）：含行为约束，不拿行为规则换 token。 */
export const TOOL_SCOPE_KEPT_GLOBAL_SKILLS: readonly string[] = Object.freeze([
  'ai-output-no-gating',
  'aoying-voice',
  'cloud2005n-voice',
  'pwt2011-voice',
  'shuorenhua',
  'wangxiaoyulrwf-voice'
])

/** DS Bot 自带的 12 本开发 / 运维技能（2026-12-26 live 目录实测；默认对业务 bot 排除，除非某角色文本点名）。 */
export const TOOL_SCOPE_BUILTIN_SKILL_NAMES: readonly string[] = Object.freeze([
  'computer-use',
  'ds-bot-maintenance',
  'ds-bot-manual',
  'ds-bot-plugin-dev',
  'dsh-doc',
  'dsh-upgrade-plugin',
  'goal-grill',
  'office',
  'office-tools',
  'official-plugins',
  'personalized-pages',
  'report-ds-bot-issue'
])

/** 与 `@deepseek-ai/dsh-skill` 的 SKILL_NAME 同一条判据；非法名字绝不能写进 excludedSkills（会让 preset 激活失败）。 */
export function isToolScopeSkillName(name: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
}

export type ToolScopeSkillRoleInput = Readonly<{
  roleId: string
  /** 该 bot 的 capabilities 里挂载的技能名（来自 DS Bot state）。 */
  mountedSkills?: readonly string[]
  /** 角色 instructions / 技能 / postgen 规则点名的技能名。 */
  namedSkills?: readonly string[]
  /** 角色表 skillDirs（目录名 = 技能名；有些角色挂的目录可能本来不存在，交给 allowed 交集过滤）。 */
  skillDirs?: readonly string[]
}>

export type ToolScopeSkillPlan = Readonly<{
  /** 该角色允许出现在目录 / 可按名加载的技能名（排序后，只含 knownSkills 里的名字）。 */
  allowed: readonly string[]
  /** 写进该角色 scope preset 的 tool-skill.config.excludedSkills（排序后）。 */
  excluded: readonly string[]
}>

export type ToolScopeSkillPlans = Readonly<{
  roles: Readonly<Record<string, ToolScopeSkillPlan>>
  /** knownSkills 里不符合 DSH isSkillName 的名字：不参与 excluded（否则整个 preset 无法激活），由调用方记日志。 */
  invalidKnownSkills: readonly string[]
}>

const KEPT = new Set(TOOL_SCOPE_KEPT_GLOBAL_SKILLS)

export function computeToolScopeSkillPlans(input: {
  knownSkills: readonly string[]
  roles: readonly ToolScopeSkillRoleInput[]
}): ToolScopeSkillPlans {
  const invalidKnownSkills = [...new Set(input.knownSkills)].filter((name) => !isToolScopeSkillName(name)).sort()
  const known = [...new Set(input.knownSkills)].filter(isToolScopeSkillName).sort()
  const knownSet = new Set(known)
  const roles: Record<string, ToolScopeSkillPlan> = {}
  for (const role of input.roles) {
    const allowed = new Set<string>()
    for (const name of [...KEPT, ...(role.mountedSkills ?? []), ...(role.namedSkills ?? []), ...(role.skillDirs ?? [])]) {
      if (knownSet.has(name)) allowed.add(name)
    }
    const allowedList = [...allowed].sort()
    const excluded = known.filter((name) => !allowed.has(name))
    roles[role.roleId] = Object.freeze({
      allowed: Object.freeze(allowedList),
      excluded: Object.freeze(excluded)
    })
  }
  return Object.freeze({
    roles: Object.freeze(roles),
    invalidKnownSkills: Object.freeze(invalidKnownSkills)
  })
}

/** 文本里点名的技能：两侧不能紧邻 [a-z0-9-]，避免把 `publish-write` 认成别人名字的一部分。 */
export function namedSkillsInText(text: string, knownSkills: readonly string[]): string[] {
  const found: string[] = []
  for (const name of knownSkills) {
    if (!isToolScopeSkillName(name)) continue
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(^|[^a-z0-9-])${escaped}([^a-z0-9-]|$)`).test(text)) found.push(name)
  }
  return found.sort()
}
