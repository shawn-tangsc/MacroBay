/**
 * Owner: platform/product-registry（**唯一允许知道产品路径的平台模块**，见
 * `platform/message-bus/boundary/crossModuleBoundary.test.ts` 的 `platform/product-registry/` 例外）。
 *
 * **产品技能目录在两种环境下的解析**（2026-12-06，用户问「新用户安装是不是默认装上了」）。
 *
 * 背景：技能目录原来是 `join(process.cwd(), ...)` 拼出来的产品路径——
 * 开发期 cwd 就是仓库根，所以本机一直好使；打包后 cwd 是用户机器上的任意位置，那个路径不存在，
 * 于是 `ensureAgentPresets` 整块不挂技能：**十二只 bot 建得出来，却一个技能都读不到**，而且是静默的。
 *
 * 现在两处各说自己的位置：
 * - 打包后：`process.resourcesPath/skills/product`（由 `electron-builder.yml` 的 `extraResources` 拷进去）；
 * - 开发期：由生成物 `@products/generated/productSkillsRoots` 给出（平台不写死任何产品路径与 id）。
 *
 * 两处都不存在时**不静默**：返回 `missing: true` 与具体候选路径，由调用方写一条具名 warn。
 * 这里只做路径决策，不读文件内容。
 *
 * 2026-12-15 移动位置：本文件原来在 `platform/desktop/main/composition/`，但平台核心目录
 * （`platform/{ai,desktop,network,ui}`）不许 import 产品代码——它引 `@products/generated/...`
 * 就是越界，边界用例红。产品路径的知识本来就该住在**产品注册表**这一层（守卫里唯一放行的平台模块），
 * 所以整块搬来这里，`composition` 侧只 import 本模块，行为一个字没变。
 */

import { PRODUCT_SKILLS_DEV_DIRS, SHARED_SKILLS_DEV_DIR } from '@products/generated/productSkillsRoots'

/** 打包后产品技能在 `resourcesPath` 下的相对目录——必须与 `electron-builder.yml` 的 `to:` 一字不差。 */
export const PRODUCT_SKILLS_RESOURCE_DIR = 'skills/product'

/** 打包后跨能力共享技能在 `resourcesPath` 下的相对目录——必须与 `electron-builder.yml` 的 `to:` 一字不差。 */
export const SHARED_SKILLS_RESOURCE_DIR = 'skills/shared'

/**
 * 开发期仓库内的相对目录（cwd 是仓库根时用它）。
 *
 * 值来自生成物：平台不许写死产品路径，也不许出现产品 id（`productBoundary` 守卫）。
 */
export const PRODUCT_SKILLS_DEV_DIR: string = (PRODUCT_SKILLS_DEV_DIRS as readonly string[])[0] ?? ''

export const SHARED_SKILLS_DEV_PATH: string = SHARED_SKILLS_DEV_DIR

export type ProductSkillsRoot =
  | Readonly<{ ok: true; root: string; source: 'packaged' | 'development' }>
  /** 两处都不存在：调用方必须记一条具名 warn，不许当「这次不需要技能」处理。 */
  | Readonly<{ ok: false; tried: readonly string[] }>

export function resolveProductSkillsRoot(input: Readonly<{
  /** `app.isPackaged`：打包后为 true。 */
  packaged: boolean
  cwd: string
  resourcesPath?: string | undefined
  exists: (path: string) => boolean
}>): ProductSkillsRoot {
  const packagedPath = input.resourcesPath === undefined
    ? undefined
    : joinPath(input.resourcesPath, PRODUCT_SKILLS_RESOURCE_DIR)
  const devPath = joinPath(input.cwd, PRODUCT_SKILLS_DEV_DIR)
  // 顺序按环境：打包后先看资源目录（开发期那条在用户机器上根本不存在，先看它只是白等一次 stat）。
  const candidates = input.packaged
    ? [packagedPath, devPath].filter((path): path is string => path !== undefined)
    : [devPath, packagedPath].filter((path): path is string => path !== undefined)
  for (const candidate of candidates) {
    if (input.exists(candidate)) {
      return { ok: true, root: candidate, source: candidate === packagedPath ? 'packaged' : 'development' }
    }
  }
  return { ok: false, tried: candidates }
}

/** 跨能力共享技能根：与产品技能同一个解析规则，但打包后落在 `resourcesPath/skills/shared`。 */
export function resolveSharedSkillsRoot(input: Readonly<{
  packaged: boolean
  cwd: string
  resourcesPath?: string | undefined
  exists: (path: string) => boolean
}>): ProductSkillsRoot {
  const packagedPath = input.resourcesPath === undefined
    ? undefined
    : joinPath(input.resourcesPath, SHARED_SKILLS_RESOURCE_DIR)
  const devPath = joinPath(input.cwd, SHARED_SKILLS_DEV_PATH)
  const candidates = input.packaged
    ? [packagedPath, devPath].filter((path): path is string => path !== undefined)
    : [devPath, packagedPath].filter((path): path is string => path !== undefined)
  for (const candidate of candidates) {
    if (input.exists(candidate)) {
      return { ok: true, root: candidate, source: candidate === packagedPath ? 'packaged' : 'development' }
    }
  }
  return { ok: false, tried: candidates }
}

/** 只拼路径、不 import node:path：这个模块要被渲染层无关的纯测试直接跑（也免得给平台加依赖）。 */
function joinPath(base: string, relative: string): string {
  const trimmed = base.endsWith('/') || base.endsWith('\\') ? base.slice(0, -1) : base
  const separator = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/'
  return `${trimmed}${separator}${relative.split('/').join(separator)}`
}
