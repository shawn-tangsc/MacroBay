import { access, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import type { AgentStoreState } from '../store/agentStore'
import { findSkillMdPath } from './skillMetadataParser'
import type { SkillService } from './skillService'

const versionFileName = '.version'

export type BuiltinSkillSyncOptions = {
  state: AgentStoreState
  service: SkillService
  resourceSkillsRoot: string
  appVersion: string
}

export async function syncBuiltinSkillsFromResource(options: BuiltinSkillSyncOptions): Promise<AgentStoreState> {
  const { service, resourceSkillsRoot, appVersion } = options
  let nextState = options.state

  try {
    await access(resourceSkillsRoot)
  } catch {
    return nextState
  }

  const entries = await readdir(resourceSkillsRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (!isSafeChildName(entry.name)) continue

    const sourcePath = join(resourceSkillsRoot, entry.name)
    if (!(await isSkillDirectory(sourcePath))) continue

    const destPath = service.getSkillDirectory(entry.name)
    const filesUpdated = !(await isUpToDate(destPath, appVersion))

    if (filesUpdated) {
      await mkdir(destPath, { recursive: true })
      await cp(sourcePath, destPath, { recursive: true })
      await writeFile(join(destPath, versionFileName), appVersion, 'utf8')
    }

    const result = await service.syncBuiltinSkill(nextState, entry.name, destPath, filesUpdated)
    nextState = result.state
  }

  return nextState
}

/**
 * 资源根下的子目录**只有自己根下就有 `SKILL.md`** 时才算一本内置技能。
 *
 * `Resources/skills/product` 是产品技能的**容器**：每份产品技能在它下一层，运行时由
 * `productSkillsRoot` 从只读的 `skills/product` 挂载，根本不走这里。把它当一本技能拷进
 * userData 后，`parseSkillMetadata` 会抛 `SKILL.md not found`，这个 reject 从
 * `bootstrapDesktopApp` 冒出来没人接住——引导停在 `replaceAgentState` 之前，窗口停在
 * `about:blank`（2026-12-16 的 0.5.1 安装包黑屏）。
 *
 * 判据用「这个目录自己是不是一本技能」，**不按目录名特判 `product`**：下一个容器目录不会叫这个名字。
 * 「是不是一本技能」复用解析器自己的 `findSkillMdPath`（`SKILL.md` / `skill.md` 两种都认），
 * 不在这里另写一份大小写规则——两处各写一份，早晚一边收一边不收。
 */
async function isSkillDirectory(sourcePath: string): Promise<boolean> {
  return (await findSkillMdPath(sourcePath)) !== null
}

async function isUpToDate(destPath: string, appVersion: string): Promise<boolean> {
  try {
    return (await readFile(join(destPath, versionFileName), 'utf8')).trim() === appVersion
  } catch {
    return false
  }
}

function isSafeChildName(name: string): boolean {
  if (!name || name === '.' || name === '..') return false
  const parentRelative = relative('safe-root', join('safe-root', name))
  return parentRelative === name && !parentRelative.startsWith(`..${sep}`) && parentRelative !== '..'
}
