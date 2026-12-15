/**
 * 会话级素材缓存（2026-12-11 真机）：**同一会话里紧接着重派**不该因为「这一轮没引用」被挡。
 *
 * 那一单的日志写得很清楚：
 * ```
 * 13:36:03 引用回复，resolved:true，hasQuotedText:true   ← 素材在，第一次派了，巳蛇拒稿
 * 13:36:54 「你现在再让巳蛇试试看」：hasReplyTo:false      ← 读者这次没引用
 * 13:36:57 ask_bot → post-goal { material: "missing" } → material-missing
 * ```
 * 「没素材不派」是对的（防空单），但对**紧接上一轮的重试**太死：素材就在上一轮里。
 *
 * 口径（Chief 2026-12-11）：
 *  - 键是 `conversationKey`（同一个聊天），不是全局——换个会话就不许沿用；
 *  - 只记**最近一次真正用过的**素材（含标题、正文、来源、发出时刻）与缓存时刻；
 *  - 有效期 `POST_MATERIAL_CACHE_TTL_MS`（10 分钟），过时即视为没有；
 *  - 沿用时要**明说**素材来自上一轮（`postMaterialReuseNote`），否则目标以为这一轮又引用了。
 *
 * 不判断内容、不改写素材：这里只做「记住 / 取回 / 过期」。
 */
import type { ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn.ts'

/** 会话内沿用窗口：10 分钟。常量只在这里，测试与文案都用它。 */
export const POST_MATERIAL_CACHE_TTL_MS = 10 * 60 * 1000

type CachedPostMaterial = Readonly<{
  material: ChannelTurnMaterial
  cachedAt: number
}>

const cache = new Map<string, CachedPostMaterial>()

/** 本轮真拿到了素材 → 记住（覆盖上一次）。*/
export function rememberPostMaterial(input: {
  conversationKey: string
  material: ChannelTurnMaterial
  now: number
}): void {
  if (input.conversationKey === '') return
  if (input.material.text.trim() === '') return
  cache.set(input.conversationKey, Object.freeze({ material: input.material, cachedAt: input.now }))
}

/** 本轮没有素材 → 看这个会话 10 分钟内是否刚用过；过时/换会话都返回 undefined。 */
export function recallPostMaterial(input: {
  conversationKey: string
  now: number
}): CachedPostMaterial | undefined {
  if (input.conversationKey === '') return undefined
  const hit = cache.get(input.conversationKey)
  if (hit === undefined) return undefined
  if (input.now - hit.cachedAt > POST_MATERIAL_CACHE_TTL_MS) return undefined
  return hit
}

/**
 * 沿用素材时写进素材块的那一行：告诉目标「这不是本轮新引用的」。
 * 时间按**读者本地钟点**说人话（HH:MM），不回退 UTC 字符串。
 */
export function postMaterialReuseNote(cachedAt: number): string {
  const at = new Date(cachedAt)
  const hh = String(at.getHours()).padStart(2, '0')
  const mm = String(at.getMinutes()).padStart(2, '0')
  return `（素材来自本会话上一轮，时间 ${hh}:${mm}）`
}

/** 诊断/用例用：清空（生产路径没有第二个写者）。 */
export function forgetPostMaterialCache(): void {
  cache.clear()
}
