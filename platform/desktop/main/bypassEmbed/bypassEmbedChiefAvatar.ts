/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * Chief 的头像：仓库素材 `assets/brand/chief-avatar.jpg` → data URL。
 * 从装配文件里抽出来的唯一理由：装配文件已经到体积门禁的上限（2026-12-13 那次是 500 行），
 * 再往它里面加职责只会把门禁顶穿；这段读素材与装配顺序无关，独立成一个聚焦模块。
 *
 * 读不到就返回 `undefined`：调用方据此不传这一项，**不把空图写进去**（写进去等于每次启动都换头像）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 读仓库里的那张 Chief 头像；没有就不传，跳过这一项。 */
export function readChiefAvatar(): { dataUrl: string } | undefined {
  try {
    const file = join(globalThis.process.cwd(), 'assets', 'brand', 'chief-avatar.jpg')
    const bytes = readFileSync(file)
    return { dataUrl: `data:image/jpeg;base64,${bytes.toString('base64')}` }
  } catch {
    return undefined
  }
}

/** Chief 头像（仓库素材）；读不到就不传，避免把空图写进去。 */
export function chiefAvatarOf(): { dataUrl: string } | undefined {
  return readChiefAvatar()
}
