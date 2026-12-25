/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：运行时「已知技能名」与角色 skillDirs 解析（文件系统只读助手）。
 * 单独成文件是为了让 dshToolScopeProfile.ts 保持在 500 行门禁内；不改变口径。
 */

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { TOOL_SCOPE_BUILTIN_SKILL_NAMES } from './dshToolScopeSkills.ts'
import type { ToolScopeBotState } from './dshToolScopeMapping.ts'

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
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    return []
  }
}

/** 运行时已知技能名（写盘时算：用户技能根 + 内置 + 能力库 + 角色 skillDirs）。 */
export function runtimeKnownSkillNames(input: {
  state: ToolScopeBotState
  dshHome: string
  presets: readonly ToolScopeSkillPresetSource[]
  env: Readonly<Record<string, string | undefined>>
}): string[] {
  const agentsHome = input.env.DSH_AGENTS_HOME ?? join(homedir(), '.agents')
  const names = new Set<string>([
    ...TOOL_SCOPE_BUILTIN_SKILL_NAMES,
    ...readDirectoryNames(join(agentsHome, 'skills')),
    ...readDirectoryNames(join(input.dshHome, 'skills')),
    ...Object.keys(input.state.capabilitySkills),
    ...input.presets.flatMap((preset) => [...skillsDirsOfPreset(preset)])
  ])
  return [...names]
}
