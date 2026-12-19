import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/**
 * 定时盘口的**第二轮**：只问两段动作（避免做什么／建议做什么）。
 *
 * 用户 2026-12-06 定的多轮：第一轮带完整快照写判断，第二轮只带第一轮结论与必要读数，
 * **不重发整份快照**——重发既慢又贵，还会把上下文推高一截。
 */
export function buildSessionOpenActionMessages(input: Readonly<{
  conclusion: Readonly<{ summary: string; direction: string; change?: string }>
  direction: Readonly<{ direction: string; rationale?: string }> | undefined
  historyGap: boolean
  language: 'zh-CN' | 'en-US'
}>): readonly StructuredModelMessage[] {
  const lines = [
    '## 第二轮：只写两段动作',
    '你已经写完这一盘的局面与预期。现在只交**两段动作**，不要重写前面的判断。',
    '',
    `第一轮的结论（方向 ${input.conclusion.direction}）：${input.conclusion.summary}`,
    ...(input.direction?.rationale === undefined ? [] : [`第一轮的理由：${input.direction.rationale}`]),
    ...(input.historyGap ? ['这一档没有该时段历史读数：历史参照只写一句缺口，不要编规律。'] : []),
    '',
    '只输出一个 JSON 对象，形如：',
    '{"sessionPlan":{"avoid":"<尽量避免做什么：这一盘最容易犯的错，写具体动作>","suggested":"<建议做什么：动作＋触发条件＋失效条件>"}}',
    '两段都必须有内容、都要具体；不写目标价、不写仓位百分比。'
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}
