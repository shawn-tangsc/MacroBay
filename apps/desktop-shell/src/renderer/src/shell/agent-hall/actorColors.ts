/**
 * 殿里头像的外圈颜色（用户 2026-12-12）：每个头像加一圈它自己的颜色，否则头像太像分不出。
 *
 * 取色一处派生：角色表里那只的 `color`（DS Bot 调色板的名字，见 `agentRoles.ts`）→ 这里的色值。
 * **色值只在这个文件出现一次**（守卫：别处再出现同组 hex 即红）。
 * 未知颜色回中性灰——不抛错、不留空，圈照样画。
 */
/**
 * 14 个角色身份色：**唯一出处**，颜色名 → 色值。
 * 2026-12-18 界面设计/用户定稿：无灰、不用无彩色；teal 必须是松石青，不是灰也不是失败色。
 * 身份色只出现在卡左色条 / 头像外圈 / 舞台节点 / 值班条 / zsh 标题段；zsh 结果段与理由仍用中性色。
 */
export const ACTOR_RING_HEX: Readonly<Record<string, string>> = Object.freeze({
  sky: '#0ea5e9',        // 天蓝
  orange: '#f97316',     // 橙
  red: '#ef4444',        // 正红
  rose: '#ec4899',       // 玫红
  periwinkle: '#7c83f5', // 长春花蓝
  green: '#10b981',      // 翠绿
  brown: '#c2703f',      // 赭铜
  yellow: '#eab308',     // 琥珀黄
  violet: '#8b5cf6',     // 紫
  lime: '#84cc16',       // 青柠
  teal: '#0d9488',       // 松石青（不是灰）
  magenta: '#d946ef',    // 品红
  aqua: '#3dfff0',       // 品牌青
  bronze: '#d4a24a'      // 古铜金
})

/** 取不到颜色时的中性回退（比旧 #7a86c9 压暗/去饱和一档；不是身份色，与 14 色 ΔE ≥30）。 */
export const ACTOR_RING_FALLBACK = '#7e86a8'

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
