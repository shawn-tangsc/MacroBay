import type { SchedulerDependencies } from './jobScheduler'
import type { JobRunStore } from './jobRunStore'

/**
 * 把「这个作业最近一次完成」与「它是否还有在跑的一轮」翻译成调度器重挂要的两个事实。
 *
 * 读的是**落盘记录**（`JobRunStore`），不是内存里的定时器状态：重启之后历史还在，间隔排期才能
 * 落在「上次完成 + 间隔」上，而不是每次启动都把到期时刻往后推一个间隔。
 * 投影（`jobScheduleView`）用同一条公式，两处必须给同一个答案。
 *
 * 两个问题分开答，因为它们管的是两件事：
 * - `lastCompletedAt` 定**下一次该什么时候**（没有完成记录 → 交给调度器从现在起算一个间隔）；
 * - `hasActiveRun` 决定**现在该不该补排**（已经在跑的那一轮结束时由 `notifyRunCompleted` 重挂，
 *   此刻再排就是同一间隔里的第二次运行）。
 */
export function createIntervalHistoryPorts(
  store: Pick<JobRunStore, 'queryRuns'>
): Pick<SchedulerDependencies, 'hasActiveRun' | 'lastCompletedAt'> {
  return {
    hasActiveRun: (definitionId) =>
      store.queryRuns({ definitionId, statuses: ['queued', 'running'], limit: 1 }).length > 0,
    lastCompletedAt: (definitionId) =>
      store.queryRuns({ definitionId, statuses: ['completed'], limit: 1 })[0]?.completedAt ?? null
  }
}