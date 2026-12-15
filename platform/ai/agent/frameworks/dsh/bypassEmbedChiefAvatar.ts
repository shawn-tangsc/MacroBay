/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 小道童的头像：素材与路径归平台角色定义（`platform/ai/agent/roles/roleAssets.ts` 的
 * `PLATFORM_ROLE_AVATAR_ASSETS.chief`），这里只把 data URL 包成 roster 入参的形状。
 *
 * 从装配文件里抽出来的唯一理由：装配文件已经到体积门禁的上限（2026-12-13 那次是 500 行），
 * 再往它里面加职责只会把门禁顶穿；这段读素材与装配顺序无关，独立成一个聚焦模块。
 *
 * 读不到就返回 `undefined`：调用方据此不传这一项，**不把空图写进去**（写进去等于每次启动都换头像）。
 */
import { readRosterAvatarImage } from './bypassEmbedDsBotAvatars.ts'

/** 读小道童那张头像；没有就不传，跳过这一项。 */
export function readChiefAvatar(): { dataUrl: string } | undefined {
  const dataUrl = readRosterAvatarImage('chief')
  return dataUrl === undefined ? undefined : { dataUrl }
}

/** 小道童头像；读不到就不传，避免把空图写进去。 */
export function chiefAvatarOf(): { dataUrl: string } | undefined {
  return readChiefAvatar()
}
