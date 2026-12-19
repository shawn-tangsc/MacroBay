/** 同一会话一次只跑一件工作；排在认领之前。 */
export type ConversationLaneRunner = <T>(workKey: string, task: () => Promise<T>) => Promise<T>

export async function inAuthorConversationLane<T, TAuthor>(
  authorInvocation: TAuthor,
  workKey: string,
  task: (laneHeld: boolean) => Promise<T>
): Promise<T> {
  const runInLane = (authorInvocation as { runInConversationLane?: ConversationLaneRunner } | undefined)?.runInConversationLane
  if (runInLane === undefined) return task(false)
  return runInLane(workKey, () => task(true))
}
