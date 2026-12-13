/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 一轮回答的**结算判据**（2026-12-13 真机「祖师爷只回开头一句」）。
 *
 * ## 缺陷形状
 *
 * 端口原来一看到「新出现的 bot 文本」就返回（`extractNewReply`），于是**一轮里第一段文字**
 * 被当成最终答复投了出去；同一轮后面 tool 调用之后写的正文再没有出口。更要紧的是：协调器
 * 拿到返回值就在 `finally` 里 `endChannelTurn(dispatchId)`，把在飞登记（含被引用的素材）
 * 一起删掉——2 秒后模型才调 `ask_bot`，`currentChannelTurnMaterial()` 已经是 null，
 * 表现为 `material: "missing"`。两个可见症状（只回开头一句 / 引用原文没变成素材）同一个根。
 *
 * ## 判据
 *
 * 「有没有答完」不靠猜时长，只看宿主自己报的运行状态：`state` 端点的 `work.bots` 里有这只
 * bot，就是这一轮还在跑（工具调用期间也在）。没有 `work.bots` 的宿主（老版本）如实返回
 * `null`——那条路退回旧行为，不假装我们知道。
 *
 * 这里只做纯判断与文本拼接，不碰网络；网络与轮询留在 `bypassEmbedDsBotChat`。
 */

type ChatItem = { kind?: string; role?: string; text?: string; seq?: number }

/** 一条 item 是不是「模型侧有字的文本」（真机是 `kind: 'bot'`，`role` 只是容错）。 */
function isBotText(item: ChatItem): boolean {
  if (typeof item.text !== 'string' || item.text.trim().length === 0) return false
  if (item.kind === 'user') return false
  if (item.kind === 'bot') return true
  return item.role !== 'user' && item.role !== 'tool'
}

/**
 * 这一轮新出现的 bot 文本，按出现顺序拼成一段。
 *
 * 一条 assistant 消息里的每个文字块在聊天页里各占一个气泡（同一 `seq`、不同 `block`），
 * 所以按顺序用空行拼起来就是读者该看到的那一轮；不是只取最后一条，也不是只取第一条。
 */
export function joinTurnBotTexts(messages: readonly ChatItem[]): string {
  return messages.filter(isBotText).map((item) => (item.text ?? '').trim()).filter((text) => text !== '').join('\n\n')
}

/**
 * 从 `state` 的回答里读「这只 bot 这一轮还在不在跑」。
 *
 * - `true`  还在跑（含工具调用期间）；
 * - `false` 这一轮已经结束；
 * - `null`  **这一版宿主不报运行状态**（没有 `work.bots`）：判不了，调用方必须如实退回旧行为，
 *   不许把「不知道」当成「跑完了」。
 */
export function botTurnRunning(state: unknown, botId: string): boolean | null {
  if (state === null || typeof state !== 'object') return null
  const work = (state as { work?: unknown }).work
  if (work === null || typeof work !== 'object') return null
  const bots = (work as { bots?: unknown }).bots
  if (bots === null || typeof bots !== 'object') return null
  return Object.prototype.hasOwnProperty.call(bots, botId)
}
