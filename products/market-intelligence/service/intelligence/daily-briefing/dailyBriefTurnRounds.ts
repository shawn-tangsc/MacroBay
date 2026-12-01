import type { DailyBriefTurnOutcome } from './dailyBriefAgentRunner'

/**
 * 回合里的两件小事，抽出来是因为 `dailyBriefAgentTurn.ts` 顶在 499 行的基线上（只许变小）。
 *
 * 两件都跟「模型到底回了什么」有关：**怎么把一段回复读成 JSON**，以及**被 provider 打断之后怎么写
 * 收口**。它们和「挑哪些事实、写成什么」是两件事，放在一起也便于一处说清 402 那类错误为什么不能
 * 冒充「格式不合法」。
 */

/**
 * 把一段模型回复读成 JSON：去掉围栏代码块，空串/非 JSON 一律 `undefined`。
 *
 * **只读文本，不判断为什么没文本**——空文本可能是 provider 报错（`status: 'error'`），那个要在
 * 调用方先判（`stopped`），否则 402 会被这里读成「格式不合法」（用户 2026-12-01 真机）。
 */
export function parseAgentReply(text: string): unknown {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, ''))
  } catch {
    return undefined
  }
}

/** 回复里说的「这是哪一步」（`select` 表示选材那一步）。 */
export function replyStage(value: unknown): unknown {
  return Boolean(value) && typeof value === 'object' ? (value as { stage?: unknown }).stage : undefined
}

/** 被 provider 打断的回合该怎么写进记录：码、明细、会话终态，三处调用点读同一份映射。 */
export type DailyBriefStoppedOutcome = DailyBriefTurnOutcome
