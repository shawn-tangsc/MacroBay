import { currentWorkLogActivity } from '../read/workLogActivity'

/** 日报/播报的活动窗口：进入 → 写日志那一行 → 移除（「先写库、再 finish」）。 */
export function withWorkLogActivity<T>(
  target: Readonly<{ actorKey: string; workKey: string; step: 'persisting' | 'notifying' }>,
  run: () => T
): T {
  const activity = currentWorkLogActivity()
  activity?.enter({ actorKey: target.actorKey, workKey: target.workKey, step: target.step })
  try {
    return run()
  } finally {
    activity?.finish(target.workKey)
  }
}
