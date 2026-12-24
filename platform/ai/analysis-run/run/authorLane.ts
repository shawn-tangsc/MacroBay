import { beginAnalysisRun, endAnalysisRun } from '@platform/ai/agent/capabilities/runtime'

/** 同一会话一次只跑一件工作；排在认领之前。每次任务（run）的换段边界在这里统一登记。 */
export type ConversationLaneRunner = <T>(workKey: string, task: () => Promise<T>) => Promise<T>

export async function inAuthorConversationLane<T, TAuthor>(
  authorInvocation: TAuthor,
  workKey: string,
  task: (laneHeld: boolean) => Promise<T>
): Promise<T> {
  const runInLane = (authorInvocation as { runInConversationLane?: ConversationLaneRunner } | undefined)?.runInConversationLane
  if (runInLane === undefined) return task(false)
  return runInLane(workKey, async () => {
    beginAnalysisRun(workKey)
    try {
      return await task(true)
    } finally {
      endAnalysisRun(workKey)
    }
  })
}
