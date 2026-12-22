import { ACTOR_RING_HEX } from '../../roles/identityColors'

/**
 * DS Bot 侧栏 bot 颜色可接受的名字：它 `host/constants.js` 的 `COLORS` + `EXTRA_COLORS`
 * （`isColor` 另外还接受 `#rrggbb`）。这是 DS Bot 的契约，不是我们的身份色调色板。
 */
export const DS_BOT_COLOR_NAMES: ReadonlySet<string> = new Set([
  'deepseek', 'blue', 'violet', 'orange', 'green', 'magenta', 'cyan', 'red', 'yellow',
  'brown', 'gray', 'black', 'aurora', 'charcoal', 'graphite', 'rose', 'sky', 'tangerine', 'cobalt'
])

const HEX_COLOR = /^#[0-9a-f]{6}$/iu

export function isDsBotColor(color: string): boolean {
  return DS_BOT_COLOR_NAMES.has(color) || HEX_COLOR.test(color)
}

/**
 * 把角色身份色名转成 DS Bot `create-bot` / `update-bot` 认识的颜色值。
 *
 * 两边调色板不同（2026-12-20 核）：角色身份色里 `periwinkle` / `lime` / `teal` 不在 DS Bot 的
 * 19 个墨色名字里，直接传会被 `isColor` 拒掉（新建时缺省、更新时忽略）。DS Bot 另外接受
 * `#rrggbb`，所以这 3 个名字按 `identityColors.ts` 的唯一色值传 hex，其余在 DS Bot 调色板里的
 * 名字原样保留（既有侧栏颜色不变）。
 */
export function dsBotColorOf(color: string | undefined): string {
  const name = (color ?? '').trim()
  if (name === '') return 'violet'
  if (DS_BOT_COLOR_NAMES.has(name)) return name
  return ACTOR_RING_HEX[name] ?? 'violet'
}
