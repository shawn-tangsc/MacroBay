/**
 * 能力包技能根（架构师 2026-12-18 契约五条；设计 §4.3「单消费者技能放包内 `skills/`」）。
 *
 * 布局与落点：
 * - 包内：`capabilities/<packId>/skills/<skillId>/SKILL.md`；
 * - 打包后：`resourcesPath/skills/capabilities/<packId>/<skillId>/SKILL.md`（每包一条显式
 *   `extraResources`，由打包线落；这里只管读）。
 *
 * 只做**路径决策**，不读技能内容、不认识任何具体包名：
 * - 开发期：扫 `capabilities/*` 下确实有 `skills/` 的包；
 * - 打包后：扫 `resourcesPath/skills/capabilities/*`；
 * - 两种环境都按 packId 字典序，**每包一个根**（不平铺、不通配）。
 *
 * `skillDirs` 里的名字仍是不带前缀的 skill id：运行时按名挂载、能力库按名去重；
 * 加前缀等于改 Bot 的技能名，是读者可见变化，所以根列表只提供目录，不改名字。
 */

/** 开发期仓库内的能力根（相对 `cwd`）。 */
export const CAPABILITY_SKILLS_DEV_DIR = 'capabilities'

/** 打包后能力包技能根（相对 `resourcesPath`）：`<packId>` 是其下一层。 */
export const CAPABILITY_SKILLS_RESOURCE_DIR = 'skills/capabilities'

export type CapabilitySkillsRootInput = Readonly<{
  packaged: boolean
  cwd: string
  resourcesPath?: string | undefined
  /** 列目录（不存在时返回空数组），返回目录项名字。 */
  readdir: (dir: string) => readonly string[]
  /** 目录是否存在。 */
  exists: (path: string) => boolean
}>

const joinPath = (base: string, ...parts: readonly string[]): string => {
  const trimmed = base.endsWith('/') || base.endsWith('\\') ? base.slice(0, -1) : base
  const separator = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/'
  return [trimmed, ...parts].join(separator)
}

function rootsUnder(baseDir: string, input: CapabilitySkillsRootInput, withSkillsSuffix: boolean): readonly string[] {
  return input.readdir(baseDir)
    .filter((name) => {
      const candidate = withSkillsSuffix ? joinPath(baseDir, name, 'skills') : joinPath(baseDir, name)
      return input.exists(candidate)
    })
    .sort((left, right) => left.localeCompare(right, 'en'))
    .map((name) => (withSkillsSuffix ? joinPath(baseDir, name, 'skills') : joinPath(baseDir, name)))
}

/**
 * 本次启动要参与技能查找的能力包根，按 packId 字典序。
 *
 * 打包后先看资源目录；没有可用条目（例如半旧安装包还没带这些目录）时退回开发期扫描——
 * 与产品技能根的解析同一个诚实口径：不存在就是空表，不报错、不静默编一个路径。
 */
export function listCapabilitySkillsRoots(input: CapabilitySkillsRootInput): readonly string[] {
  const packagedBase = input.resourcesPath === undefined
    ? undefined
    : joinPath(input.resourcesPath, CAPABILITY_SKILLS_RESOURCE_DIR)
  const devBase = joinPath(input.cwd, CAPABILITY_SKILLS_DEV_DIR)
  if (input.packaged && packagedBase !== undefined) {
    const packagedRoots = rootsUnder(packagedBase, input, false)
    if (packagedRoots.length > 0) return packagedRoots
  }
  return rootsUnder(devBase, input, true)
}

export type SkillRootEntry = Readonly<{ label: string; dir: string }>

/**
 * 同名技能守卫：同一个 skill 目录名在 {产品根、各能力包根、共享根} 里只许出现一次。
 *
 * 运行时按目录名挂载、能力库按名字去重：两份同名，谁生效取决于根的顺序，
 * 而这正是「改了 A 生效的却是 B」这类问题。返回可读的违规行（空表＝通过）。
 */
export function duplicateSkillNamesOf(
  roots: readonly SkillRootEntry[],
  readdir: (dir: string) => readonly string[]
): readonly string[] {
  const seen = new Map<string, string>()
  const offenders: string[] = []
  for (const root of roots) {
    for (const name of readdir(root.dir)) {
      const previous = seen.get(name)
      if (previous === undefined) {
        seen.set(name, root.label)
        continue
      }
      offenders.push(`"${name}" 同时出现在 ${previous} 与 ${root.label}`)
    }
  }
  return offenders
}
