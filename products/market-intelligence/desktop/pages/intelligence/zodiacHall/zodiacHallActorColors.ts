/**
 * 殿里头像的外圈颜色（用户 2026-12-12）：每个头像加一圈它自己的颜色，否则头像太像分不出。
 *
 * 取色一处派生：角色表里那只的 `color`（DS Bot 调色板的名字，见 `agentRoles.ts`）→ 这里的色值。
 * **色值只在这个文件出现一次**（守卫：别处再出现同组 hex 即红）。
 * 未知颜色回中性灰——不抛错、不留空，圈照样画。
 */
import { allAgentRoles } from '../../../../contracts/agentRoles'

/** DS Bot 调色板 → 色值。来源：DS Bot 调色板；**此处是唯一出处**。 */
export const ACTOR_RING_HEX: Readonly<Record<string, string>> = Object.freeze({
  /**
   * 全部取自 DS Bot 自己的 INKS 表（`client.js` 的 `var INKS`），**主色 = 表里第一个值**，
   * 与侧栏 bot 标识里显示的是同一个色（用户 2026-12-12：殿里的颜色要和 DS Bot 里一致）。
   * 改色要跟着 DS Bot 那张表一起改 —— 这里是唯一出处。
   */
  deepseek: '#4d6bfe',
  charcoal: '#141416',
  graphite: '#2d2d2d',
  rose: '#ec2f6b',
  sky: '#0aa8d6',
  tangerine: '#ff6900',
  cobalt: '#082dff',
  black: '#000000',
  brown: '#9a6b44',
  red: '#ff3e51',
  orange: '#ff6b1a',
  yellow: '#ffb020',
  green: '#10b981',
  cyan: '#06b6d4',
  blue: '#2563eb',
  violet: '#8b5cf6',
  magenta: '#f43f85',
  gray: '#8a8f98',
  aurora: '#00b8d4'
})

/** 取不到颜色时的中性灰（不是「没有」——圈仍要画出来，只是不带身份色）。 */
export const ACTOR_RING_FALLBACK = '#6b7280'

/** 某只角色头像外圈的色值：角色表 `color` → 色值；没配或不在调色板里回中性灰。 */
export function actorColorOf(actorKey: string): string {
  const role = allAgentRoles.find((candidate) => candidate.agentId === actorKey)
  const name = (role?.color ?? '').trim()
  if (name === '') return ACTOR_RING_FALLBACK
  return ACTOR_RING_HEX[name] ?? ACTOR_RING_FALLBACK
}

/** 未启用（午马/亥猪）：圈保留但降饱和 + 降透明，别让读者以为它是活的。 */
export function actorRingStyleOf(input: { actorKey: string; enabled: boolean }): Record<string, string> {
  return {
    '--actor-ring': actorColorOf(input.actorKey),
    '--actor-ring-alpha': input.enabled ? '1' : '0.45',
    '--actor-ring-saturate': input.enabled ? '1' : '0.35'
  }
}
