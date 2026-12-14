/**
 * 子鼠八步的**步骤 id 与顺序**（2026-12-15，用户拍的盘中详情页原型 v2）。
 *
 * 为什么单独一份数据表：八步是读者面的一段结构（抽屉里「它是怎么想到的」那八行），
 * 而它的来源是记录里的逐问答案。**id 与顺序只在这里定**：记录层按这里的 id 写，渲染层按这里的顺序画。
 * 读者人话名在 `workLog` 文案表（`hall.detailStep*`，中英各一份）——那是可见文案的唯一出处；
 * 两边都不许在别处再抄一份（抄一份的结果就是「推送说纳指急动、详情说规则未记录」）。
 *
 * `questionId` 与 `stepId` 的差别只有两处历史命名：`chip` 是方向那一问、`plan` 是动作那一问。
 * 记录层落 `sessionTrace` 时按 **stepId** 写（不是调用序号：`call_index` 只是调用序，重试会挪位）。
 */
export const MARKET_STATE_STEP_IDS = Object.freeze([
  'move', 'nature', 'sync', 'watch', 'direction', 'conclusion', 'action', 'report'
] as const)

export type MarketStateStepId = typeof MARKET_STATE_STEP_IDS[number]

/** 记录里逐问答案的一项：步骤 id + 那一步的结论原文。 */
export type MarketStateStepTrace = Readonly<{ questionId: MarketStateStepId; text: string }>

/** 问题 id → 步骤 id 的唯一映射（只有 chip 与 plan 两个历史名要换）。 */
export function marketStateStepIdOf(questionId: string): MarketStateStepId | undefined {
  if (questionId === 'chip') return 'direction'
  if (questionId === 'plan') return 'action'
  return (MARKET_STATE_STEP_IDS as readonly string[]).includes(questionId) ? questionId as MarketStateStepId : undefined
}
