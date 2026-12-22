/**
 * 平台通用角色的**静态素材**（头像）配置与路径解析。
 *
 * 头像不是一个写死在读取逻辑里的常量：它是角色定义的数据字段（`avatarAsset`）。
 * 以后换默认头像只改这张表或换素材文件，不改读取逻辑。
 *
 * 路径有两种基址，相对路径必须一模一样：
 * - 开发期：仓库根（`cwd`）；
 * - 打包后：`process.resourcesPath`（`electron-builder.yml` 的 `extraResources`
 *   把 `assets/avatars` 整目录拷到 `<resources>/assets/avatars`）。
 *
 * 0.5.1 的缺陷就是只按 `cwd` 读：装好的包里没有 `contents/Resources/assets/avatars`，
 * 头像静默退回图形，界面上看不出来。这里按环境给候选、**第一个真的存在**的才算；
 * 两处都不存在就返回 `ok:false` 与试过的路径，让调用方留一条具名日志——不是静默。
 */

import { findPlatformRole, PLATFORM_ROLES } from './platformRoles'

/**
 * 平台通用角色的头像素材（相对仓库根 / 打包后 resources 根，两处一字不差）。
 *
 * 从角色定义表派生，**不在这里手写第二份**：头像就是角色的一条数据字段。
 */
export const PLATFORM_ROLE_AVATAR_ASSETS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.values(PLATFORM_ROLES).map((role) => [role.id, role.avatarAsset]))
)

export type RoleAvatarPath =
  | Readonly<{ ok: true; path: string; source: 'packaged' | 'development' }>
  | Readonly<{ ok: false; tried: readonly string[] }>

/**
 * 解析一个静态素材文件（相对路径，如 `assets/avatars/<file>`）在两个基址下的位置。
 *
 * 候选按环境排序：打包后先 `resourcesPath`（开发期那条在用户机器上根本不存在，
 * 先看它只是白等一次 stat）；开发期先仓库根。只有文件真的存在才算命中。
 *
 * 产品侧角色的素材（例如十二生肖头像）也走这一条：两边相对路径同一形状，
 * 别各写一份拼接逻辑。
 */
export function resolveAssetPath(input: Readonly<{
  asset: string
  /** `app.isPackaged`：打包后为 true。 */
  packaged: boolean
  cwd: string
  resourcesPath?: string | undefined
  /** 文件存在性判断（用例注入）。 */
  exists: (path: string) => boolean
}>): RoleAvatarPath {
  const asset = input.asset
  const packagedPath = input.resourcesPath === undefined ? undefined : joinPath(input.resourcesPath, asset)
  const devPath = joinPath(input.cwd, asset)
  const candidates = input.packaged
    ? [packagedPath, devPath]
    : [devPath, packagedPath]
  const tried: string[] = []
  for (const candidate of candidates) {
    if (candidate === undefined) continue
    tried.push(candidate)
    if (input.exists(candidate)) {
      return { ok: true, path: candidate, source: candidate === packagedPath ? 'packaged' : 'development' }
    }
  }
  return { ok: false, tried }
}

/** 解析一个**平台角色**的头像文件路径。未知角色返回 `ok:false`（不猜目录）。 */
export function resolveRoleAvatarPath(input: Readonly<{
  roleId: string
  packaged: boolean
  cwd: string
  resourcesPath?: string | undefined
  exists: (path: string) => boolean
}>): RoleAvatarPath {
  const asset = findPlatformRole(input.roleId)?.avatarAsset
  if (asset === undefined) return { ok: false, tried: [] }
  return resolveAssetPath({ ...input, asset })
}

/** 只拼路径、不 import node:path：这一层要被纯测试直接跑，也不给平台加依赖。 */
function joinPath(base: string, relative: string): string {
  const trimmed = base.endsWith('/') || base.endsWith('\\') ? base.slice(0, -1) : base
  const separator = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/'
  return `${trimmed}${separator}${relative.split('/').join(separator)}`
}
