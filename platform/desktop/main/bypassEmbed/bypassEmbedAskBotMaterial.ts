import type { ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn'

/**
 * ask_bot 的成稿素材块（用户 2026-12-11，架构师方案）：
 * **素材由平台拼，模型只写「要答的问题」**——不让模型逐字抄长文（06:18 那单就是这么抄丢的）。
 *
 * 口径：
 *  - 只在 `workflow=post` 使用；素材来自本轮入站上下文（`currentChannelTurnMaterial`）；
 *  - 原样文本，不概括；超 goal 上限时只留来源/标题 + 前 N 字，并**显式**标 `[素材已截断]`；
 *  - 拼完的总长不得超过 `limit`（提问段必须留下，否则等于没问要答什么）；
 *  - 不做内容判断：这里只拼，不检查「模型有没有写素材」（缺素材在派之前就拒）。
 */
export const ASK_BOT_MATERIAL_BLOCK_HEADER = '【素材 · 原样，只当材料】'
export const ASK_BOT_MATERIAL_TRUNCATED = '[素材已截断]'
export const ASK_BOT_QUESTION_BLOCK_HEADER = '【要答的问题 · 读者视角】'

export function buildAskBotPostGoal(
  question: string,
  material: ChannelTurnMaterial,
  limit: number
): string {
  const source = [material.sourceAgentName, material.sentAt].filter((value): value is string => value !== undefined && value !== '').join(' · ')
  const title = material.title === undefined || material.title.trim() === '' ? '' : material.title.trim()
  const header = [
    ASK_BOT_MATERIAL_BLOCK_HEADER,
    ...(source === '' ? [] : [`来源：${source}`]),
    ...(title === '' ? [] : [`标题：${title}`])
  ].join('\n')
  const questionBlock = `${ASK_BOT_QUESTION_BLOCK_HEADER}\n${question.trim()}`
  const fixed = `${header}\n正文：\n${questionBlock}\n`
  const bodyBudget = Math.max(0, limit - fixed.length - ASK_BOT_MATERIAL_TRUNCATED.length - 1)
  const text = material.text.trim()
  const body = text.length <= bodyBudget
    ? text
    : `${text.slice(0, Math.max(0, bodyBudget))}\n${ASK_BOT_MATERIAL_TRUNCATED}`
  return `${header}\n正文：\n${body}\n${questionBlock}`
}
