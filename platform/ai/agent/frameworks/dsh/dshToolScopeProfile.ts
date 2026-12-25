/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**把策略写成 DSH profile 数据**（policy JSON + profile 插件文件 + scope preset 标记块）。
 *
 * 顺序（失败即停，不写后续）：
 *   1. 读 DS Bot state（读不到就不写——拿不到挂载技能时写技能白名单会误剪固定角色的技能）；
 *   2. 近 7 天用量并集（读不到退回冻结快照并记日志）→ 工具策略；
 *   3. 技能白名单（角色挂载 + 6 本全局保留 + 文本点名）；
 *   4. 写 policy JSON → 写插件文件 → 在 cordis.patch.yml 里替换自己的标记块（插件行 + 26 个 scope preset）；
 *   5. 写后读回校验；任何一步失败返回具名原因，不抛、不影响 bot 启动。
 *
 * 只动自己的标记块；其它写者（presets / mcp / dsbot / workspace / notice）一字节不动。
 * `MACROBAY_TOOL_SCOPE=off` 时不写并把已有标记块撤掉（ready 侧再把 agentPreset 清回默认）。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { CHANNEL_BOT_NAME, CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'

import { readRosterMap } from './dshDsBotState.ts'
import { TOOL_SCOPE_BLOCK_BEGIN, TOOL_SCOPE_BLOCK_END } from './dshPatchWriter.ts'
import { buildToolScopeRoleMap, readToolScopeBotState } from './dshToolScopeMapping.ts'
import { computeToolScopePolicy, type ToolScopePolicy, type ToolScopeRoleInput, type ToolScopeUsage } from './dshToolScopePolicy.ts'
import { computeToolScopeSkillPlans, namedSkillsInText, type ToolScopeSkillPlan, type ToolScopeSkillPlans } from './dshToolScopeSkills.ts'
import { resolveSkillDir, runtimeKnownSkillNames, skillsDirsOfPreset } from './dshToolScopeKnownSkills.ts'
import { scanToolScopeUsage } from './dshToolScopeUsage.ts'
import {
  TOOL_SCOPE_USAGE_CACHE_FILE_NAME,
  TOOL_SCOPE_USAGE_CACHE_TTL_MS,
  readToolScopeUsageCache,
  writeToolScopeUsageCache
} from './dshToolScopeUsageCache.ts'
import { TOOL_SCOPE_FALLBACK_USAGE } from './dshToolScopeUsageSnapshot.ts'

export const TOOL_SCOPE_PLUGIN_SOURCE_NAME = 'macrobayToolScopePlugin.mjs'
export const TOOL_SCOPE_PLUGIN_FILE_NAME = 'macrobay-tool-scope.mjs'
export const TOOL_SCOPE_POLICY_FILE_NAME = 'macrobay-tool-scope.json'
export const TOOL_SCOPE_PRESET_PREFIX = 'macrobay-scope-'
export const TOOL_SCOPE_PRESET_ROW_PREFIX = 'preset-macrobay-scope-'
export const TOOL_SCOPE_PROFILE_PLUGIN_ID = 'macrobay-tool-scope'

export type ToolScopePresetSource = Readonly<{
  id: string
  skillDir?: string
  skillDirs?: readonly string[]
  tools?: readonly string[]
  builtinTools?: readonly string[]
}>

export type ToolScopeProfilePaths = Readonly<{
  profileDir: string
  patchFile: string
  policyFile: string
  pluginFile: string
}>

export function toolScopeProfilePaths(dshHome: string, profile = 'web'): ToolScopeProfilePaths {
  const profileDir = join(dshHome, 'profiles', profile)
  return Object.freeze({
    profileDir,
    patchFile: join(profileDir, 'cordis.patch.yml'),
    policyFile: join(profileDir, TOOL_SCOPE_POLICY_FILE_NAME),
    pluginFile: join(profileDir, TOOL_SCOPE_PLUGIN_FILE_NAME)
  })
}

export function toolScopePresetIdOf(roleId: string): string {
  return `${TOOL_SCOPE_PRESET_PREFIX}${roleId}`
}

const yaml = (value: string): string => JSON.stringify(value)

export type ToolScopeProfilePlan = Readonly<{
  policy: ToolScopePolicy
  skillPlans: ToolScopeSkillPlans
  /** 生成角色（不含 chief）+ chief + channel-bot。 */
  roleIds: readonly string[]
  presetIds: Readonly<Record<string, string>>
  customSkillDirs: Readonly<Record<string, readonly string[]>>
  usageSource: 'scan' | 'cache' | 'fallback' | 'injected'
  usageFiles: number
}>

export function planToolScopeProfile(input: {
  dshHome: string
  root: string
  presets: readonly ToolScopePresetSource[]
  skillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  sharedSkillsRoot?: string
  env?: Readonly<Record<string, string | undefined>>
  now?: number
  /** 用例可显式指向缓存文件；默认 `<profile>/macrobay-tool-scope-usage.json`。 */
  usageCacheFile?: string
  /** 用例注入：跳过会话日志扫描。 */
  usage?: ToolScopeUsage
  /** 用例注入：覆盖从磁盘枚举的已知技能名。 */
  knownSkills?: readonly string[]
}): ToolScopeProfilePlan | undefined {
  const state = readToolScopeBotState(input.dshHome)
  if (state === undefined) return undefined
  const env = input.env ?? globalThis.process.env
  const generated = input.presets.filter((preset) => preset.id !== 'chief')
  const roleInputs: ToolScopeRoleInput[] = generated.map((preset) => ({
    id: preset.id,
    ...(preset.tools === undefined ? {} : { tools: preset.tools }),
    ...(preset.builtinTools === undefined ? {} : { builtinTools: preset.builtinTools })
  }))
  let usage: ToolScopeUsage
  let usageSource: 'scan' | 'cache' | 'fallback' | 'injected'
  let usageFiles = 0
  const now = input.now ?? Date.now()
  if (input.usage !== undefined) {
    usage = input.usage
    usageSource = 'injected'
  } else {
    const cacheFile = input.usageCacheFile ??
      join(input.dshHome, 'profiles', 'web', TOOL_SCOPE_USAGE_CACHE_FILE_NAME)
    const cached = readToolScopeUsageCache(cacheFile)
    const cacheFresh = cached !== undefined
      && now - cached.scannedAt >= 0
      && now - cached.scannedAt < TOOL_SCOPE_USAGE_CACHE_TTL_MS
    if (cacheFresh) {
      usage = cached.usage
      usageSource = 'cache'
    } else {
      const scan = scanToolScopeUsage({ dshHome: input.dshHome, root: input.root, now })
      if (scan.ok) {
        usage = scan.usage
        usageSource = 'scan'
        usageFiles = scan.files
        writeToolScopeUsageCache(cacheFile, now, usage)
      } else if (cached !== undefined) {
        usage = cached.usage
        usageSource = 'cache'
      } else {
        usage = TOOL_SCOPE_FALLBACK_USAGE
        usageSource = 'fallback'
      }
    }
  }
  const policy = computeToolScopePolicy({ roles: roleInputs, usage })
  const roleIds = [...generated.map((preset) => preset.id), 'chief', 'channel-bot']
  const rosterMap = readRosterMap(input.root)
  const roleMap = buildToolScopeRoleMap({ state, rosterMap })
  const botOfRole: Record<string, string> = {}
  for (const [botId, roleId] of Object.entries(roleMap.roleByBotId)) {
    if (botOfRole[roleId] === undefined) botOfRole[roleId] = botId
  }
  const known = input.knownSkills !== undefined
    ? [...input.knownSkills]
    : runtimeKnownSkillNames({ state, dshHome: input.dshHome, presets: generated, env })
  const customSkillDirs: Record<string, readonly string[]> = {}
  for (const preset of generated) {
    const dirs: string[] = []
    for (const dir of skillsDirsOfPreset(preset)) {
      const resolved = resolveSkillDir({
        dir,
        ...(input.skillsRoot === undefined ? {} : { skillsRoot: input.skillsRoot }),
        ...(input.capabilitySkillsRoots === undefined ? {} : { capabilitySkillsRoots: input.capabilitySkillsRoots }),
        ...(input.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: input.sharedSkillsRoot })
      })
      if (resolved !== undefined) dirs.push(resolved)
    }
    customSkillDirs[preset.id] = dirs
  }
  const skillRoles = roleIds.map((roleId) => {
    const botId = botOfRole[roleId]
    const mounted = botId === undefined ? [] : [...(state.botSkills[botId] ?? [])]
    const instructionText = botId === undefined ? '' : (state.botInstructions[botId] ?? '')
    const contentText = mounted.map((name) => state.capabilitySkills[name]?.content ?? '').join('\n')
    const named = namedSkillsInText([instructionText, contentText].join('\n'), known)
    const preset = generated.find((candidate) => candidate.id === roleId)
    return {
      roleId,
      mountedSkills: mounted,
      namedSkills: named,
      ...(preset === undefined ? {} : { skillDirs: skillsDirsOfPreset(preset) })
    }
  })
  const skillPlans = computeToolScopeSkillPlans({ knownSkills: known, roles: skillRoles })
  const presetIds: Record<string, string> = {}
  for (const roleId of roleIds) presetIds[roleId] = toolScopePresetIdOf(roleId)
  return Object.freeze({
    policy,
    skillPlans,
    roleIds: Object.freeze(roleIds),
    presetIds: Object.freeze(presetIds),
    customSkillDirs: Object.freeze(customSkillDirs),
    usageSource,
    usageFiles
  })
}

function toolPresetLines(input: {
  roleId: string
  policy: ToolScopePolicy
  skillPlan: ToolScopeSkillPlan
  customSkillDirs: readonly string[]
}): string[] {
  const role = input.policy.roles[input.roleId]
  if (role === undefined) throw new Error(`tool-scope policy missing role ${input.roleId}`)
  const builtin = new Set(role.builtin)
  const lines: string[] = []
  const push = (...rows: string[]): void => { lines.push(...rows) }
  push(
    `    - id: ${TOOL_SCOPE_PRESET_ROW_PREFIX}${input.roleId}`,
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    `        id: ${toolScopePresetIdOf(input.roleId)}`,
    '        plugins:',
    '          - id: agent-instructions',
    "            name: '@deepseek-ai/dsh-agent-instructions'",
    '            config:',
    '              maxBytes: 65536',
    '          - id: time-context',
    "            name: '@deepseek-ai/dsh-time-context'",
    '          - id: compaction',
    '            name: cordis:group',
    '            group: true',
    '            isolate:',
    '              compaction: true',
    '              toolResultPruner: true',
    '            config:',
    '              - id: compaction-basic',
    "                name: '@deepseek-ai/dsh-compaction-basic'",
    '              - id: command-compact',
    "                name: '@deepseek-ai/dsh-command-compact'",
    '              - id: tool-result-pruner',
    "                name: '@deepseek-ai/dsh-compaction-tool-result-pruner'",
    '                config:',
    '                  thresholdChars: 8192',
    '                  headChars: 4096',
    '                  tailChars: 1024',
    '          - id: skill-filesystem',
    "            name: '@deepseek-ai/dsh-skill-filesystem'"
  )
  if (input.customSkillDirs.length > 0) {
    push('            config:', '              customSkillDirs:')
    for (const dir of input.customSkillDirs) push(`                - ${yaml(dir)}`)
  }
  push(
    '          - id: tool-skill',
    "            name: '@deepseek-ai/dsh-tool-skill'",
    '            config:',
    `              excludedSkills: ${JSON.stringify(input.skillPlan.excluded)}`
  )
  const fsAllowed = ['read', 'read_image', 'write', 'edit', 'apply_patch'].filter((name) => builtin.has(name))
  if (fsAllowed.length > 0) {
    push(
      '          - id: tool-fs',
      "            name: '@deepseek-ai/dsh-tool-fs'",
      '            config:',
      `              read: ${builtin.has('read')}`,
      `              readImage: ${builtin.has('read_image')}`,
      `              write: ${builtin.has('write')}`,
      `              edit: ${builtin.has('edit')}`,
      `              applyPatch: ${builtin.has('apply_patch')}`
    )
  }
  if (builtin.has('glob') || builtin.has('grep')) {
    push(
      '          - id: tool-fs-search',
      "            name: '@deepseek-ai/dsh-tool-fs-search'",
      '            config:',
      '              sampleOverCapGlobResults: false'
    )
  }
  if (builtin.has('bash') || builtin.has('pwsh')) {
    push(
      '          - id: tool-bash',
      "            name: '@deepseek-ai/dsh-tool-bash'",
      "            disabled: !!js process.platform === 'win32'",
      '          - id: tool-pwsh',
      "            name: '@deepseek-ai/dsh-tool-pwsh'",
      "            disabled: !!js process.platform !== 'win32'"
    )
  }
  if (builtin.has('job_output') || builtin.has('job_list') || builtin.has('job_kill')) {
    push('          - id: tool-jobs', "            name: '@deepseek-ai/dsh-tool-jobs'")
  }
  if (builtin.has('web_fetch') || builtin.has('web_search')) {
    push(
      '          - id: tool-web',
      "            name: '@deepseek-ai/dsh-tool-web'",
      '            config:',
      `              search: ${builtin.has('web_search')}`,
      `              fetch: ${builtin.has('web_fetch')}`,
      '              searchTimeoutMs: 60000'
    )
  }
  if (['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view'].some((name) => builtin.has(name))) {
    push('          - id: tool-schedule', "            name: '@deepseek-ai/dsh-tool-schedule'")
  }
  if (builtin.has('todo_write')) {
    push(
      '          - id: tool-todo',
      "            name: '@deepseek-ai/dsh-tool-todo'",
      '            config:',
      '              allowParallelInProgress: true'
    )
  }
  if (builtin.has('present')) push('          - id: present', "            name: '@deepseek-ai/dsh-tool-present'")
  if (builtin.has('cordis_inspect')) push('          - id: tool-cordis', "            name: '@deepseek-ai/dsh-tool-cordis'")
  return lines
}

export function buildToolScopeBlock(input: {
  dshHome: string
  profile?: string
  appLogFile?: string
  plan: Pick<ToolScopeProfilePlan, 'policy' | 'skillPlans' | 'roleIds' | 'customSkillDirs'>
}): string {
  const profile = input.profile ?? 'web'
  const paths = toolScopeProfilePaths(input.dshHome, profile)
  const lines: string[] = [
    TOOL_SCOPE_BLOCK_BEGIN,
    '- insert:',
    `    - id: ${TOOL_SCOPE_PROFILE_PLUGIN_ID}`,
    "      name: './macrobay-tool-scope.mjs'",
    '      config:',
    `        dshHome: ${yaml(input.dshHome)}`,
    `        policyFile: ${yaml(paths.policyFile)}`,
    `        profile: ${yaml(profile)}`,
    `        chiefName: ${yaml(CHIEF_NAME)}`,
    `        channelBotName: ${yaml(CHANNEL_BOT_NAME)}`
  ]
  if (input.appLogFile !== undefined) lines.push(`        appLogFile: ${yaml(input.appLogFile)}`)
  for (const roleId of input.plan.roleIds) {
    const skillPlan = input.plan.skillPlans.roles[roleId]
    if (skillPlan === undefined) throw new Error(`tool-scope skill plan missing role ${roleId}`)
    lines.push(...toolPresetLines({
      roleId,
      policy: input.plan.policy,
      skillPlan,
      customSkillDirs: input.plan.customSkillDirs[roleId] ?? []
    }))
  }
  lines.push(TOOL_SCOPE_BLOCK_END, '')
  return lines.join('\n')
}

function replaceBlock(existing: string, block: string): string {
  const begin = existing.indexOf(TOOL_SCOPE_BLOCK_BEGIN)
  const end = existing.indexOf(TOOL_SCOPE_BLOCK_END)
  if (begin >= 0 && end > begin) {
    const before = existing.slice(0, begin).trimEnd()
    const after = existing.slice(end + TOOL_SCOPE_BLOCK_END.length).replace(/^\s*\n/, '').trimEnd()
    return [before, block.trimEnd(), after].filter((part) => part.length > 0).join('\n') + '\n'
  }
  const base = existing.trim().length === 0 || existing.trim() === '[]' ? '' : `${existing.trimEnd()}\n`
  return `${base}${block}`
}

function removeBlock(existing: string): string {
  const begin = existing.indexOf(TOOL_SCOPE_BLOCK_BEGIN)
  const end = existing.indexOf(TOOL_SCOPE_BLOCK_END)
  if (begin < 0 || end <= begin) return existing
  const before = existing.slice(0, begin).trimEnd()
  const after = existing.slice(end + TOOL_SCOPE_BLOCK_END.length).replace(/^\s*\n/, '').trimEnd()
  const next = [before, after].filter((part) => part.length > 0).join('\n')
  return next.length === 0 ? '' : `${next}\n`
}

function writeIfChanged(path: string, content: string): 'written' | 'unchanged' | `failed: ${string}` {
  try {
    if (existsSync(path) && readFileSync(path, 'utf8') === content) return 'unchanged'
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, 'utf8')
    return readFileSync(path, 'utf8') === content ? 'written' : 'failed: read-back-mismatch'
  } catch (error) {
    return `failed: ${error instanceof Error ? error.message : String(error)}`
  }
}

export type EnsureToolScopeResult = Readonly<{
  status: 'written' | 'unchanged' | 'removed' | 'disabled' | 'skipped' | `failed: ${string}`
  reason?: string
  usageSource?: ToolScopeProfilePlan['usageSource']
  roleCount?: number
  unknownNames?: readonly string[]
  ignoredUsageRoles?: readonly string[]
}>

export function ensureToolScopeProfile(input: {
  dshHome: string
  root: string
  profile?: string
  appLogFile?: string
  presets: readonly ToolScopePresetSource[]
  skillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  sharedSkillsRoot?: string
  env?: Readonly<Record<string, string | undefined>>
  now?: number
  usageCacheFile?: string
  usage?: ToolScopeUsage
  knownSkills?: readonly string[]
}): EnsureToolScopeResult {
  const profile = input.profile ?? 'web'
  const paths = toolScopeProfilePaths(input.dshHome, profile)
  const env = input.env ?? globalThis.process.env
  let existingPatch = ''
  try {
    if (existsSync(paths.patchFile)) existingPatch = readFileSync(paths.patchFile, 'utf8')
  } catch (error) {
    return { status: `failed: read ${error instanceof Error ? error.message : String(error)}` }
  }
  if (env.MACROBAY_TOOL_SCOPE === 'off') {
    if (!existingPatch.includes(TOOL_SCOPE_BLOCK_BEGIN)) return { status: 'disabled', reason: 'env-off' }
    const next = removeBlock(existingPatch)
    try {
      writeFileSync(paths.patchFile, next, 'utf8')
      return readFileSync(paths.patchFile, 'utf8') === next
        ? { status: 'removed' }
        : { status: 'failed: read-back-mismatch' }
    } catch (error) {
      return { status: `failed: write ${error instanceof Error ? error.message : String(error)}` }
    }
  }
  const plan = planToolScopeProfile({
    dshHome: input.dshHome,
    root: input.root,
    presets: input.presets,
    ...(input.skillsRoot === undefined ? {} : { skillsRoot: input.skillsRoot }),
    ...(input.capabilitySkillsRoots === undefined ? {} : { capabilitySkillsRoots: input.capabilitySkillsRoots }),
    ...(input.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: input.sharedSkillsRoot }),
    env,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.usage === undefined ? {} : { usage: input.usage }),
    usageCacheFile: input.usageCacheFile ?? join(paths.profileDir, TOOL_SCOPE_USAGE_CACHE_FILE_NAME),
    ...(input.knownSkills === undefined ? {} : { knownSkills: input.knownSkills })
  })
  if (plan === undefined) return { status: 'skipped', reason: 'state-unavailable' }
  const policyJson = JSON.stringify({
    version: 1,
    roles: Object.fromEntries(Object.entries(plan.policy.roles).map(([roleId, role]) => [
      roleId,
      { keep: role.keep, deny: role.deny }
    ]))
  })
  const policyResult = writeIfChanged(paths.policyFile, policyJson)
  if (policyResult.startsWith('failed:')) return { status: policyResult }
  let pluginSource: string
  try {
    pluginSource = readFileSync(join(__dirname, TOOL_SCOPE_PLUGIN_SOURCE_NAME), 'utf8')
  } catch (error) {
    return { status: `failed: plugin-source ${error instanceof Error ? error.message : String(error)}` }
  }
  const pluginResult = writeIfChanged(paths.pluginFile, pluginSource)
  if (pluginResult.startsWith('failed:')) return { status: pluginResult }
  let block: string
  try {
    block = buildToolScopeBlock({
      dshHome: input.dshHome,
      profile,
      ...(input.appLogFile === undefined ? {} : { appLogFile: input.appLogFile }),
      plan
    })
  } catch (error) {
    return { status: `failed: build ${error instanceof Error ? error.message : String(error)}` }
  }
  const nextPatch = replaceBlock(existingPatch, block)
  const patchResult = writeIfChanged(paths.patchFile, nextPatch)
  if (patchResult.startsWith('failed:')) return { status: patchResult }
  if (!readFileSync(paths.patchFile, 'utf8').includes(TOOL_SCOPE_BLOCK_BEGIN)) {
    return { status: 'failed: read-back missing block' }
  }
  const changed = policyResult === 'written' || pluginResult === 'written' || patchResult === 'written'
  return {
    status: changed ? 'written' : 'unchanged',
    usageSource: plan.usageSource,
    roleCount: plan.roleIds.length,
    unknownNames: plan.policy.unknownNames.map((entry) => `${entry.roleId}:${entry.name}`),
    ignoredUsageRoles: plan.policy.ignoredUsageRoles
  }
}
