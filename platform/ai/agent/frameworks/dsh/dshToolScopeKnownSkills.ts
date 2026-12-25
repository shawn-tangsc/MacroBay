/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：运行时「已知技能名」与角色 skillDirs 解析（文件系统只读助手）。
 * 单独成文件是为了让 dshToolScopeProfile.ts 保持在 500 行门禁内；不改变口径。
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { TOOL_SCOPE_BUILTIN_SKILL_NAMES } from './dshToolScopeSkills.ts'

export type ToolScopeSkillPresetSource = Readonly<{
  skillDir?: string
  skillDirs?: readonly string[]
}>

export function skillsDirsOfPreset(preset: ToolScopeSkillPresetSource): readonly string[] {
  if (preset.skillDirs !== undefined && preset.skillDirs.length > 0) return preset.skillDirs
  return preset.skillDir === undefined ? [] : [preset.skillDir]
}

export function resolveSkillDir(input: {
  dir: string
  skillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  sharedSkillsRoot?: string
}): string | undefined {
  const candidates: string[] = []
  if (input.skillsRoot !== undefined) candidates.push(join(input.skillsRoot, input.dir))
  for (const root of input.capabilitySkillsRoots ?? []) candidates.push(join(root, input.dir))
  if (input.sharedSkillsRoot !== undefined) candidates.push(join(input.sharedSkillsRoot, input.dir))
  return candidates.find((candidate) => existsSync(candidate))
}

function readDirectoryNames(dir: string): string[] {
  try {
    // 技能目录常是软链接（如 ~/.agents/skills/* -> superpowers/...），Dirent.isDirectory() 对它是 false；
    // 必须用 statSync（跟随链接）判断，否则 48 本用户技能只读到 2 本。
    return readdirSync(dir).filter((name) => {
      try {
        return statSync(join(dir, name)).isDirectory()
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}

/**
 * 运行时已知技能名：只收「启动时真的可能出现在 bot 目录里」的——
 * 12 本 DS Bot 内置 + `~/.agents/skills`（当前 bypass HOME 隔离看不到，留作将来）+ `<dshHome>/skills`。
 *
 * **不把能力库技能名/角色 skillDirs 塞进来**：能力库技能按 agent 作用域注册，未挂载的本来不在目录；
 * 放进 excludedSkills 后，运行中给 bot 新挂一个能力库已有技能会被排到下次重启才生效（架构师复核阻断 1）。
 */
export function runtimeKnownSkillNames(input: {
  dshHome: string
  env: Readonly<Record<string, string | undefined>>
}): string[] {
  const configuredAgentsHome = input.env.DSH_AGENTS_HOME
  const agentsHome = configuredAgentsHome !== undefined && configuredAgentsHome.trim() !== ''
    ? configuredAgentsHome
    : join(homedir(), '.agents')
  const names = new Set<string>([
    ...TOOL_SCOPE_BUILTIN_SKILL_NAMES,
    ...readDirectoryNames(join(agentsHome, 'skills')),
    ...readDirectoryNames(join(input.dshHome, 'skills'))
  ])
  return [...names]
}
