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
  deepseek: '#4d6bfe',
  blue: '#3b82f6',
  violet: '#8b5cf6',
  orange: '#f97316',
  green: '#22c55e',
  magenta: '#d946ef',
  cyan: '#06b6d4',
  red: '#ef4444',
  yellow: '#eab308',
  brown: '#a16207',
  gray: '#6b7280',
  black: '#1f2937',
  aurora: '#14b8a6',
  charcoal: '#374151',
  graphite: '#52525b',
  rose: '#f43f5e',
  sky: '#0ea5e9',
  tangerine: '#fb923c',
  cobalt: '#2563eb'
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
