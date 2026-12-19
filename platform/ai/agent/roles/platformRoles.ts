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
 *   打包后基址=`process.resourcesPath`），由 `scripts/release/avatar-packaging.test.mjs` 钉住。
 */
import type { LocalizedText } from '../../../product-manifest'
import {
  CHANNEL_BOT_HOME_NAME,
  CHANNEL_BOT_HOME_NAME_EN,
  CHANNEL_BOT_NAME,
  CHIEF_HOME_NAME,
  CHIEF_HOME_NAME_EN,
  CHIEF_NAME
} from './platformRoleNames'

export type PlatformRoleId = 'chief' | 'channel-bot'

/** 固定角色的身份色名（色值只在 `identityColors.ts` 一处；这里只给名字）。 */
export type PlatformRoleColor = 'aqua' | 'bronze'

export type PlatformRole = Readonly<{
  id: PlatformRoleId
  /** 完整显示名（唯一来源 `platformRoleNames.ts`）。 */
  name: string
  /** 首页星座显示名（与设置页/Bot 的完整名分开；用户 2026-12-17 定）。 */
  homeTitle: LocalizedText
  /** 默认头像素材，相对仓库根 / 打包后 resources 根。 */
  avatarAsset: string
  /** 身份色名（2026-12-18 定：chief=aqua 品牌青；channel-bot=bronze 古铜金 #d4a24a）。 */
  color: PlatformRoleColor
}>

export const PLATFORM_ROLES: Readonly<Record<PlatformRoleId, PlatformRole>> = Object.freeze({
  chief: Object.freeze({
    id: 'chief' as const,
    name: CHIEF_NAME,
    homeTitle: Object.freeze({ 'zh-CN': CHIEF_HOME_NAME, 'en-US': CHIEF_HOME_NAME_EN }),
    avatarAsset: 'assets/avatars/chief-avatar.jpg',
    color: 'aqua'
  }),
  'channel-bot': Object.freeze({
    id: 'channel-bot' as const,
    name: CHANNEL_BOT_NAME,
    homeTitle: Object.freeze({ 'zh-CN': CHANNEL_BOT_HOME_NAME, 'en-US': CHANNEL_BOT_HOME_NAME_EN }),
    avatarAsset: 'assets/avatars/founder-avatar.jpg',
    color: 'bronze'
  })
})

/** 按 id 取角色定义；未知 id 返回 undefined（不猜）。 */
export function findPlatformRole(id: string): PlatformRole | undefined {
  return (PLATFORM_ROLES as Readonly<Record<string, PlatformRole | undefined>>)[id]
}
