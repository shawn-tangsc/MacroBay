import type { StructuredModelMessage, StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { isSessionPlanBlock } from './sessionOpenPlanRule'

/**
 * 盘口的**第二轮**：只补两段动作（用户 2026-12-06）。
 *
 * 语义（与编排器的失败路径一起定）：
 * - 第二轮**没跑起来**（超时/未就绪/抛错）→ 写缺口段，整盘照常发布；
 * - 跑起来但两段缺 → 拒收（结构化字段判定）。
 *
 * ② / A3 层从产品的 `analysisSessionPlanRound.ts` 搬入能力包；判定取同包 `sessionOpenPlanRule`。
 */
export type SessionPlanRoundOutcome =
  | Readonly<{ kind: 'merged'; sessionPlan: Readonly<{ avoid: string; suggested: string }>; ms: number }>
  | Readonly<{ kind: 'gap'; ms: number; errorCode: string }>
  | Readonly<{ kind: 'rejected' }>

export const sessionPlanGap = Object.freeze({ avoid: '这次没拿到：第二轮没有完成', suggested: '这次没拿到：第二轮没有完成' })

export function sessionPlanFrom(output: unknown): unknown {
  if (typeof output === 'string') {
    try {
      const parsed = JSON.parse(output) as { sessionPlan?: unknown }
      return parsed.sessionPlan ?? parsed
    } catch {
      return undefined
    }
  }
  if (output !== null && typeof output === 'object') {
    const record = output as { sessionPlan?: unknown }
    return record.sessionPlan ?? record
  }
  return undefined
}

export async function runSessionPlanRound(input: Readonly<{
  messages: readonly StructuredModelMessage[]
  invoke: (request: Readonly<{ messages: StructuredModelMessage[]; taskId: string; timeoutMs: number; abortSignal: AbortSignal; parse: (value: unknown) => unknown; providerId?: string; modelId?: string }>) => Promise<StructuredModelTaskResult<unknown>>
  taskId: string
  timeoutMs: number
  signal: AbortSignal
  model: Readonly<{ providerId?: string; modelId?: string }>
  now: () => number
}>): Promise<SessionPlanRoundOutcome> {
  const startedAt = input.now()
  let call: StructuredModelTaskResult<unknown> | undefined
  try {
    call = await input.invoke({
      taskId: input.taskId,
      messages: [...input.messages],
      timeoutMs: input.timeoutMs,
      abortSignal: input.signal,
      ...input.model,
      parse: (value) => value
    })
  } catch {
    call = undefined
  }
  const ms = input.now() - startedAt
  if (call?.ok !== true) return { kind: 'gap', ms, errorCode: call === undefined ? 'threw' : call.errorCode }
  const plan = sessionPlanFrom(call.output)
  return isSessionPlanBlock(plan) ? { kind: 'merged', sessionPlan: plan, ms } : { kind: 'rejected' }
}
