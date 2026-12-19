/**
 * 14 个角色身份色：**唯一出处**，颜色名 → 色值（2026-12-18 界面设计/用户定稿）。
 *
 * 无灰、不用无彩色；teal 必须是松石青，不是灰也不是失败色。殿内界面（卡左色条 / 头像外圈 /
 * 舞台节点 / 值班条 / zsh 标题段）与 DSH 旁路写进 DS Bot 的侧栏颜色都从这里取值，不另抄一份。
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
