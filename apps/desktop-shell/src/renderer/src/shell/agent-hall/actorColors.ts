/**
 * 殿里头像的外圈颜色（用户 2026-12-12）：每个头像加一圈它自己的颜色，否则头像太像分不出。
 *
 * 取色一处派生：角色表里那只的 `color`（身份色名）→ `identityColors.ts` 的色值。
 * **色值只在 `platform/ai/agent/roles/identityColors.ts` 出现一次**，这里只做壳层查询。
 * 未知颜色回中性灰——不抛错、不留空，圈照样画。
 */
import { ACTOR_RING_FALLBACK, ACTOR_RING_HEX } from '@platform/ai/agent/roles/identityColors'

export { ACTOR_RING_FALLBACK, ACTOR_RING_HEX }

/** 某只角色头像外圈的色值：名册投影给的 `color` 名 → 色值；没配或不在调色板里回退中性色。 */
export function actorColorOf(color: string | undefined): string {
  const name = (color ?? '').trim()
  if (name === '') return ACTOR_RING_FALLBACK
  return ACTOR_RING_HEX[name] ?? ACTOR_RING_FALLBACK
}

/** 身份色查询（zsh 标题段用）：只认 14 色表里的名字，未知/缺失返回 undefined（整行中性，不硬塞回退色）。 */
export function actorIdentityColorOf(color: string | undefined): string | undefined {
  const name = (color ?? '').trim()
  return name === '' ? undefined : ACTOR_RING_HEX[name]
}

/** 未启用（声明 enabled=false）：圈保留但降饱和 + 降透明，别让读者以为它是活的。 */
export function actorRingStyleOf(input: { color?: string; enabled: boolean }): Record<string, string> {
  return {
    '--actor-ring': actorColorOf(input.color),
    '--actor-ring-alpha': input.enabled ? '1' : '0.45',
    '--actor-ring-saturate': input.enabled ? '1' : '0.35'
  }
}
