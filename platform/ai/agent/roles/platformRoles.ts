/**
 * 平台通用角色的**定义表**：id、显示名、头像素材。
 *
 * 一个角色一条，字段就是数据：换默认头像改这里或换素材文件，不改读取逻辑；
 * 以后要加「角色设置页」也读这张表（这一层先不做界面入口）。
 *
 * 两条硬约束：
 * - `id`（`chief` / `channel-bot`）与显示名字面量不许动：设置页按它们认人，改了那两只
 *   就从界面上消失（用户 2026-12-10 才说过「以为这两只不存在」）。
 * - 头像素材的相对路径与 `electron-builder.yml` 的落点一字不差（开发期基址=仓库根，
 *   打包后基址=`process.resourcesPath`），由 `scripts/release/brand-avatar-packaging.test.mjs` 钉住。
 */
import { CHANNEL_BOT_NAME, CHIEF_NAME } from './platformRoleNames'

export type PlatformRoleId = 'chief' | 'channel-bot'

export type PlatformRole = Readonly<{
  id: PlatformRoleId
  /** 完整显示名（唯一来源 `platformRoleNames.ts`）。 */
  name: string
  /** 默认头像素材，相对仓库根 / 打包后 resources 根。 */
  avatarAsset: string
}>

export const PLATFORM_ROLES: Readonly<Record<PlatformRoleId, PlatformRole>> = Object.freeze({
  chief: Object.freeze({
    id: 'chief' as const,
    name: CHIEF_NAME,
    avatarAsset: 'assets/brand/chief-avatar.jpg'
  }),
  'channel-bot': Object.freeze({
    id: 'channel-bot' as const,
    name: CHANNEL_BOT_NAME,
    avatarAsset: 'assets/brand/founder-avatar.jpg'
  })
})

/** 按 id 取角色定义；未知 id 返回 undefined（不猜）。 */
export function findPlatformRole(id: string): PlatformRole | undefined {
  return (PLATFORM_ROLES as Readonly<Record<string, PlatformRole | undefined>>)[id]
}
