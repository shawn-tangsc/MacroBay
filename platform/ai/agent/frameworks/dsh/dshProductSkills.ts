import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { getPlatformLog } from '@platform/desktop/main/composition/platformCore.ts'
// 产品路径的知识住在产品注册表（2026-12-15 移出 platform/desktop：平台核心目录不许 import 产品代码）。
import { resolveProductSkillsRoot, resolveSharedSkillsRoot } from '@platform/product-registry/productSkillsRoot.ts'

/**
 * 产品技能目录的解析与清单日志（从 `composition/dshComposition.ts` 抽出来，2026-12-09）。
 *
 * 抽出的理由只有一个：装配那个文件已经到 500 行硬线，而「预置写盘前移到启动」要往里加东西——
 * 先把它自己的这段搬走，再加，而不是抬基线。
 *
 * 语义一个字没变：打包后读 `resourcesPath/skills/product`、开发期读生成物给的目录、
 * 两处都没有就返回 `undefined` 并留一条具名 warn（不许静默不挂技能）。
 */
export function productSkillsRootOf(
  input: Readonly<{ isPackaged: boolean; resourcesPath: string }>
): { skillsRoot: string } | { skillsRoot: undefined } {
  const resolved = resolveProductSkillsRoot({
    packaged: input.isPackaged,
    cwd: globalThis.process.cwd(),
    resourcesPath: input.resourcesPath,
    exists: (path) => existsSync(path)
  })
  if (resolved.ok) {
    // 用户 2026-12-06：启动时打一行日志，列出本机实际可用的 skill 数量与 id，少一份即异常。
    const ids = listSkillIds(resolved.root)
    getPlatformLog().log('info', 'dsh.product-skills', {
      source: resolved.source, count: ids.length, ids
    })
    return { skillsRoot: resolved.root }
  }
  getPlatformLog().log('warn', 'dsh.product-skills-missing', { tried: resolved.tried })
  return { skillsRoot: undefined }
}

/** 跨能力共享技能根：同一套「打包后读 resourcesPath、开发期读仓库」的解析，失败不静默。 */
export function sharedSkillsRootOf(
  input: Readonly<{ isPackaged: boolean; resourcesPath: string }>
): { sharedSkillsRoot: string } | { sharedSkillsRoot: undefined } {
  const resolved = resolveSharedSkillsRoot({
    packaged: input.isPackaged,
    cwd: globalThis.process.cwd(),
    resourcesPath: input.resourcesPath,
    exists: (path) => existsSync(path)
  })
  if (resolved.ok) {
    const ids = listSkillIds(resolved.root)
    getPlatformLog().log('info', 'dsh.shared-skills', {
      source: resolved.source, count: ids.length, ids
    })
    return { sharedSkillsRoot: resolved.root }
  }
  getPlatformLog().log('warn', 'dsh.shared-skills-missing', { tried: resolved.tried })
  return { sharedSkillsRoot: undefined }
}

/** 这个根下「有 SKILL.md 的目录名」就是可用的技能 id；读不到就是空（调用方按 0 份记异常）。 */
function listSkillIds(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}
