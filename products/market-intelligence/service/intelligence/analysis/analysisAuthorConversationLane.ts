import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'

/**
 * 同一会话一次只跑一件工作（用户 2026-12-16：一个申猴不可能同时回答问题）。
 *
 * 排在「认领」之前：认领会把运行行和殿上的动作翻成 running 并进活动条；先认领再排车道，
 * 后面还没轮到问的也会显示「进行中」。所以拿到车道才认领，没轮到的留在 queued。
 * 已经切到生肖 bot 的档位由那只 bot 自己调用模型（DSH 侧的凭据/模型）。
 */
export type ConversationLaneRunner = <T>(workKey: string, task: () => Promise<T>) => Promise<T>

export async function inAuthorConversationLane<T>(
  authorInvocation: Pick<StructuredModelInvocationService, 'invoke'> | undefined,
  workKey: string,
  task: (laneHeld: boolean) => Promise<T>
): Promise<T> {
  const runInLane = (authorInvocation as { runInConversationLane?: ConversationLaneRunner } | undefined)?.runInConversationLane
  if (runInLane === undefined) return task(false)
  return runInLane(workKey, () => task(true))
}
